# Registro de cambios

## [0.2.5] — Performance Optimization (candidato local, no publicado)

Integración final local sobre `develop` en `ea5a1210`; esta entrada no representa una etiqueta, publicación, despliegue ni aprobación de promoción.

- Backend: guardia de administración compartida/exclusiva, publicación SHARE/escritor, padres por fila SHARE/escritor y ejemplares concretos exclusivos; se reemplazó la barrera global de inventario. Revalidación y reintentos solo tras rollback confirmado. Contexto de política por operación, verificaciones de capacidad de esquema agrupadas y lecturas históricas por lotes. [Protocolo local y validación pendiente](docs/architecture/concurrency-v025-pending.md).
- Reservas: listado paginado sin barrido global de vencimientos; reconciliación focal y scheduler único por heap para reservas, mora y restricciones. Señales postcommit y recuperación local sin outbox persistente. [Arquitectura operativa](docs/architecture/performance-v025.md), [contrato de mora](backend/docs/overdue-scheduler-contract.md).
- Frontend: se reducen consultas repetidas en los escenarios de detalle, historial y foco del panel; no cambia el contrato HTTP. [Alcance y evidencia](docs/development/performance-v025-verification.md).
- Metadatos de ambos paquetes npm y sus lockfiles: 0.2.5. OpenAPI conserva la versión independiente de contrato 0.1.0 y documenta la respuesta 503 de la raíz cuando el scheduler queda indisponible; los dos artefactos generados están sincronizados. [Convención de generación](docs/architecture/openapi.md).

**Puerta de promoción cerrada:** resultados offline y de dobles no prueban latencia, coste ni carreras reales. [Matriz de aceptación y pendientes](docs/development/performance-v025-verification.md); [protocolo de medición no ejecutado](backend/scripts/benchmarks/PROTOCOL.md).
