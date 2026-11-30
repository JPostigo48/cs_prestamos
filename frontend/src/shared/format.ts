function institutionalDate(value: string, options: Intl.DateTimeFormatOptions) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Fecha no disponible'
    : date.toLocaleString('es-PE', {
        timeZone: 'America/Lima', day: '2-digit', month: 'short', year: 'numeric',
        ...options,
      })
}

export const dateTime = (value: string) => institutionalDate(value, { hour: '2-digit', minute: '2-digit' })
export const shortDate = (value: string) => institutionalDate(value, {})
