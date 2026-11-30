import { computed, onScopeDispose, ref, type InjectionKey } from 'vue'
import { getSession, subscribeSessionChanges, type AuthSession } from '../auth/api/auth-api'
import { useRemote } from '../../shared/composables/useRemote'
import { getUser, type UserProfile } from './api/student-api'

export const accessRoleLabels = { USUARIO: 'Usuario', OPERADOR: 'Operador', ADMINISTRADOR: 'Administrador' } as const

export function useOwnProfile(session: AuthSession | null) {
  const active = ref(!!session)
  const invalidate = () => { active.value = false }
  const initialSession = JSON.stringify(session)

  // El router conserva el control de la navegación. Ocultamos la identidad
  // anterior también durante el intervalo antes de que se desmonte el layout.
  const checkSession = (current: AuthSession | null = getSession()) => {
    if (JSON.stringify(current) !== initialSession) invalidate()
    return active.value
  }
  const unsubscribe = subscribeSessionChanges(checkSession)
  window.addEventListener('session-expired', invalidate)
  onScopeDispose(() => {
    unsubscribe()
    window.removeEventListener('session-expired', invalidate)
  })

  const remote = useRemote(async (signal): Promise<UserProfile | null> => {
    if (!session || !checkSession()) return null
    const result = await getUser(session.user.id, signal).finally(() => {
      if (!signal.aborted) checkSession()
    })
    if (signal.aborted || !active.value) return null
    if (result && result.id !== session.user.id) throw new Error('El perfil no corresponde a la sesión')
    return result
  }, active)

  const profile = {
    ...remote,
    data: computed(() => active.value ? remote.data.value : null),
    refresh: async () => {
      if (!remote.loading.value && checkSession()) await remote.refresh()
    },
  }
  return { profile, active, invalidate, checkSession }
}

export const ownProfileKey: InjectionKey<ReturnType<typeof useOwnProfile>['profile']> = Symbol('own-profile')
