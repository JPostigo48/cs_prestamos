# Registro de cambios

## [0.2.7] — Integración local de reglas, términos y mantenimiento (no publicada)

- Catálogo declarativo con 35 políticas (29 históricas conservadas y seis directas); inasistencia por umbrales 2/3/5 en ventana móvil de 30 días para la nueva línea, sin retroactividad legacy. Vencimientos focales ordenados por plazo e ID y cancelación sin sanción para impedimento acreditado al plazo; datos no acreditables se difieren. Las directas requieren instante del hecho, versión de publicación actual y referencia interna del incidente: deduplicación por titular e ID de incidente además de clave de reintento; no equivale a detectar hechos semánticamente idénticos.
- La vista pública y los diálogos de lectura/aceptación renderizan el texto recibido de la API con nodos seguros, tablas y anclas Unicode; la matriz muestra también directas, SET_ZERO y suspensión indefinida sin importes locales. No se reescribe ninguna publicación histórica. El documento editorial v0.2.7 **no** es un número de versión publicado en BD.
- CLI de init/reset con validación offline y dry-run de lectura. Reset exige una confirmación exacta del destino y vacía transaccionalmente 25 tablas sin respaldo automático; init conserva sus guardas y exige tablas vacías, no es un publicador incremental. [Procedimiento único y límites](docs/operations/database.md).
- Documentación manual de [episodios](docs/architecture/loan-episodes-integration.md) y [scheduler](docs/architecture/overdue-scheduler-contract.md) centralizada; artefactos técnicos conservados junto a consumidores. Metadatos npm de backend/frontend y lockfiles a 0.2.7 sin cambios de dependencias.
- La gestión de usuarios incorpora búsqueda paginada y la ficha del recurso muestra una cronología operativa filtrable para operadores y administradores, sin evidencias ni identificadores personales.
- El Project Showcase incorpora el [UML global](docs/architecture/uml/modelo-dominio-global.puml), las láminas de dominio y el [modelo físico](docs/architecture/uml/modelo-base-datos.puml). La API documenta 88 operaciones, DB describe 25 tablas y T&C distingue la línea base editorial de la publicación obtenida del backend. Se actualizan la [planificación](docs/planning/README.md) y el [registro de aportes](docs/planning/academic-progress.md).
- Verificaciones de presentación sintéticas y sin red; no se ejecutó DB, Neon ni publicación. Elegibilidad histórica no comprobable no elimina registros automáticamente; las pruebas offline no certifican compatibilidad PostgreSQL real, recuperación de datos ni revocación efectiva de JWT.

## [0.2.6] — UI/UX Refinement and Administrative Improvements (integración local, no publicada)

- Solicitudes: lista paginada sin cuerpos de evidencia, detalle bajo demanda y PDF con firma temporal; búsqueda y decisión auditada. [Contrato](docs/development/registration-review-v026.md).
- Administración: bloqueo institucional independiente de cuenta, rol, vinculación, confianza y sanciones; causales manuales configuradas, sin inventar causales oficiales. [Contrato](docs/development/institutional-block-v026.md).
- Operación e inventario: entregas dentro de ventana, contador snapshot sin polling; historial staff y transiciones de ejemplares paginados. [Entregas](docs/development/reservation-pickups-v026.md), [historial](docs/development/loans-contracts.md).
- Manifiestos y lockfiles backend/frontend a 0.2.6. OpenAPI generado desde decoradores en [backend](backend/openapi.json) y [frontend](frontend/public/generated/project/openapi.json); versión del contrato permanece independiente en 0.1.0. [Verificación y límites](docs/development/integration-v026.md).

## [0.2.5] — Performance Optimization (candidato local, no publicado)

Integración final local sobre `develop` en `ea5a1210`; esta entrada no representa una etiqueta, publicación, despliegue ni aprobación de promoción.

- Backend: guardia de administración compartida/exclusiva, publicación SHARE/escritor, padres por fila SHARE/escritor y ejemplares concretos exclusivos; se reemplazó la barrera global de inventario. Revalidación y reintentos solo tras rollback confirmado. Contexto de política por operación, verificaciones de capacidad de esquema agrupadas y lecturas históricas por lotes. [Protocolo local y validación pendiente](docs/architecture/concurrency-v025-pending.md).
- Reservas: listado paginado sin barrido global de vencimientos; reconciliación focal y scheduler único por heap para reservas, mora y restricciones. Señales postcommit y recuperación local sin outbox persistente. [Arquitectura operativa](docs/architecture/performance-v025.md), [contrato de mora](./docs/architecture/overdue-scheduler-contract.md).
- Frontend: se reducen consultas repetidas en los escenarios de detalle, historial y foco del panel; no cambia el contrato HTTP. [Alcance y evidencia](docs/development/performance-v025-verification.md).
- Metadatos de ambos paquetes npm y sus lockfiles: 0.2.5. OpenAPI conserva la versión independiente de contrato 0.1.0 y documenta la respuesta 503 de la raíz cuando el scheduler queda indisponible; los dos artefactos generados están sincronizados. [Convención de generación](docs/architecture/openapi.md).

**Puerta de promoción cerrada:** resultados offline y de dobles no prueban latencia, coste ni carreras reales. [Matriz de aceptación y pendientes](docs/development/performance-v025-verification.md); [protocolo de medición no ejecutado](backend/scripts/benchmarks/PROTOCOL.md).
