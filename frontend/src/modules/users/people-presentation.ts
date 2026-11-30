const internalId = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i

/** Los errores operativos no deben copiar referencias internas al texto visible. */
export function peopleError(message: string): string {
  if (internalId.test(message) || /\bID de usuario como ID de cuenta\b|\/storage\/v1\/object\/|registration-evidence\//i.test(message)) {
    return 'No se pudieron verificar los datos necesarios. Vuelve a consultar antes de continuar.'
  }
  return message
}
