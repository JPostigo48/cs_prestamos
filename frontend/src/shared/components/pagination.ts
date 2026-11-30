type PageWindow = {
  /** Página confirmada, entera con base 1. */
  page: number
  /** Límite positivo de esa consulta (eco válido, o límite solicitado si no hay eco). */
  pageSize: number
  /** Filas del lote remoto, antes de cualquier filtro local de la vista. */
  itemCount: number
}

/** Metadatos normalizados por el consumidor; el componente no deduce continuidad del lote. */
export type PaginationModel = PageWindow & (
  | { total: number; next: 'yes' | 'no' }
  | { total: null; next: 'yes' | 'no' | 'possible' }
)
