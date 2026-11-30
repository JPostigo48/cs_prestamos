import type { PolicyOption, Severity } from '../return-policy'

const levels: readonly Severity[] = ['LEVE', 'MODERADA', 'GRAVE']

function penalty(option: PolicyOption) {
  if (option.trustEffect === 'SET_ZERO') return '0 %'
  if (option.trustEffect === 'NONE' || option.penaltyPoints === 0) return '0'
  return option.penaltyPoints === null ? 'No disponible' : `−${option.penaltyPoints}`
}

function suspension(option: PolicyOption) {
  if (option.suspensionType === 'INDEFINIDA') return 'indefinite'
  if (option.suspensionType === 'NINGUNA') return 0
  return option.suspensionType === 'TEMPORAL' && option.suspensionDays ? option.suspensionDays : null
}

export function severityPresentation(options: PolicyOption[]) {
  const ordered = levels.flatMap(severity => {
    const option = options.find(item => item.severity === severity)
    return option ? [{ option, severity, sentences: option.criteria.condition.trim().split(/(?<=[.!?])\s+|\n{2,}/u) }] : []
  })

  // The historical document can repeat its general guidance as a suffix. Keep it
  // once only when shared by all options, leaving at least one sentence per level.
  const clarifications: string[] = []
  if (ordered.length > 1) {
    const first = ordered[0]!.sentences
    while (ordered.every(({ sentences }) => sentences.length > 1 && sentences.at(-1) === first.at(-1))) {
      clarifications.unshift(first.at(-1)!)
      ordered.forEach(({ sentences }) => sentences.pop())
    }
  }

  const choices = ordered.map(({ option, severity, sentences }) => {
    const fullCriterion = sentences.join(' ')
    // Some versions repeat these notes unevenly; keep them in help even then.
    const operational = sentences.filter(sentence => !/^(?:Excluir desgaste normal\b|Mayor gravedad acreditada\b|No duplicar descripciones equivalentes\b)/i.test(sentence))
    const compact = operational.join(' ')
    const criterion = compact.length > 160 && operational.length > 1 ? operational[0]! : compact
    return {
      severity,
      criterion,
      helpCriterion: criterion !== fullCriterion ? fullCriterion : '',
      consequence: option.consequence,
      penalty: penalty(option),
      trustAtZero: option.trustEffect === 'SET_ZERO',
      suspension: suspension(option),
    }
  })
  return { choices, clarifications: clarifications.join(' ') }
}

export type SeverityChoice = ReturnType<typeof severityPresentation>['choices'][number]
