# Registro de cambios

## [0.2.5] — Performance Optimization (candidato local, no publicado)

Integrado localmente sobre `develop` desde el preflight `19dc3e1`; esta entrada no representa una etiqueta, publicación, despliegue ni aprobación de promoción.

- Backend: deduplicación por transacción de barreras de inventario/publicación, contexto de política por operación, verificaciones de capacidad de esquema agrupadas y lecturas de políticas históricas por lotes. Se conservan las barreras globales; no se ha implementado bloqueo fino. [Decisión y protocolo pendiente](docs/architecture/concurrency-v025-pending.md).
- Reservas: listado paginado sin barrido global de vencimientos; reconciliación focal y scheduler único por heap para reservas, mora y restricciones. Señales postcommit y recuperación local sin outbox persistente. [Arquitectura operativa](docs/architecture/performance-v025.md), [contrato de mora](backend/docs/overdue-scheduler-contract.md).
- Frontend: se reducen consultas repetidas en los escenarios de detalle, historial y foco del panel; no cambia el contrato HTTP. [Alcance y evidencia](docs/development/performance-v025-verification.md).
- Metadatos de los dos paquetes npm y sus lockfiles: 0.2.5. OpenAPI conserva la versión independiente de contrato 0.1.0; no se modifican operaciones ni DTO. [Convención de generación](docs/architecture/openapi.md).

**Puerta de promoción cerrada:** resultados offline y de dobles no prueban latencia, coste ni carreras reales. [Matriz de aceptación y pendientes](docs/development/performance-v025-verification.md); [protocolo de medición no ejecutado](backend/scripts/benchmarks/PROTOCOL.md).
