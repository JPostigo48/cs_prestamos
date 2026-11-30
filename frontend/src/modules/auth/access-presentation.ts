import { ApiError } from '../../shared/api/client'

export function loginError(cause: unknown) {
  if (cause instanceof ApiError) {
    if (cause.status === 400 || cause.status === 401 || cause.status === 403)
      return 'No pudimos iniciar sesión con esos datos. Revisa tu correo y contraseña.'
    if (cause.status === 429) return 'Hubo demasiados intentos. Espera un momento antes de volver a ingresar.'
  }
  return 'No pudimos iniciar sesión en este momento. Intenta de nuevo; si el problema continúa, contacta con el personal.'
}

export function googleAccessError(cause: unknown) {
  if (cause instanceof ApiError && cause.status === 429)
    return 'Hubo demasiados intentos. Espera un momento antes de volver a intentarlo.'
  if (cause instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(cause.status))
    return 'No pudimos verificar el acceso con Google. Usa la cuenta institucional aprobada o vuelve a iniciar sesión con tu contraseña.'
  return 'El acceso con Google no está disponible en este momento. Intenta de nuevo o inicia sesión con correo y contraseña.'
}

export function registrationError(cause: unknown) {
  if (cause instanceof ApiError) {
    if (cause.status === 409) return 'No se pudo enviar la solicitud. Vuelve a consultar y aceptar los términos vigentes. Si el problema continúa, contacta con el personal.'
    if (cause.status === 429) return 'Hubo demasiados intentos. Espera un momento antes de enviar la solicitud de nuevo.'
  }
  return 'No se pudo enviar la solicitud. Revisa los datos y el archivo adjunto; si el problema continúa, contacta con el personal.'
}

export function termsReadError(error: string, status: number | null, document: string) {
  if (!error) return ''
  if (status === 403) return `No tienes permiso para consultar ${document}.`
  return `No se pudo consultar ${document}.`
}

export function termsAcceptanceError(cause: unknown) {
  if (cause instanceof ApiError && cause.status === 403) return 'No tienes permiso para registrar esta aceptación.'
  return 'No se pudo registrar la aceptación. Vuelve a consultar los términos antes de intentarlo de nuevo.'
}
