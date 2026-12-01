# Concurrencia v0.2.5: alcance conservador y protocolo pendiente

Este documento delimita el protocolo **pendiente**, no la aprobación de un cambio a locks finos. [Decisión operativa](performance-v025.md) y [matriz de gate](../development/performance-v025-verification.md).

Esta entrega **no sustituye** la barrera global de inventario por locks de
granularidad fina. Solo deduplica, por identidad del runtime transaccional, las
dos barreras existentes: inventario `SHARE ROW EXCLUSIVE NOWAIT` sobre
`categorias_recurso`, `recursos`, `ejemplares` y publicación `SHARE NOWAIT`
sobre `reglas_uso`, `versiones_regla`, `versiones_terminos`. Orden actual:
**inventario → publicación → usuarios → préstamos/reservas → ejemplares →
recursos → categorías** según el writer. No se autoriza adquirir estas barreras
después de bloquear filas ni cambiarles el modo. La captura de configuración
dejó de repetir la barrera de publicación; las lecturas de política siguen
protegidas contra INSERT fantasma en la consulta de vigente y fallback histórico.
El borrado excepcional de categoría mantiene su guardia NOWAIT adicional para
referencias JSON/texto sin FK; no convertirla a una adquisición bloqueante.

**Evidencia limitada:** un doble de transacción con dos llamadas paralelas y
dos secuenciales ejecuta 2 consultas de barrera, frente a 8 antes (4 pares);
una nueva transacción vuelve a adquirir 2. La captura elimina 1 consulta de
publicación por reserva nueva; dos escenarios de sanción en dobles bajaron de
11 a 9 y de 12 a 10 consultas, respectivamente. No son cifras de PostgreSQL, ni prueban mejora
de latencia. Sigue habiendo serialización de operaciones disjuntas en
inventario: NO etiquetar esta entrega como solución de granularidad fina.

Para la sustitución completa, inventariar también writers implícitos de
`UPDATE`, reactivar, retirar, mover y agregar ejemplares/recursos/categorías,
publicaciones y todas las salidas derivadas (no-show, suspensión, mora, cierre,
absolución). Establecer un orden único antes de cualquier fila: guardias de
publicación/ausencia de referencias; **todos** los usuarios afectados, ordenados
por ID (sin adquirir otro titular reteniendo el primero); préstamos; reservas;
categorías; recursos; ejemplares. Las lecturas compartidas de categoría/recurso
deben bloquear también el movimiento/reparentado, y los cambios deben usar
exclusividad. Releer asociaciones después de adquirir los locks y validar los
`UPDATE` condicionados; no hacer upgrades ni extender conjuntos en orden
inverso. Si cambia el descubrimiento, abortar la transacción y redescubrir con
límite **solo** tras aborto confirmado. No reintentar confirmación incierta,
error de esquema ni rechazo de negocio. Mantener efectos postcommit del
scheduler y rechazos posteriores a confirmación. No sustituir PostgreSQL por
mutex ni retirar la guardia de publicación sin cerrar el caso de inserts
fantasma (incluido fallback histórico) y escritores no coordinados.

Pendiente: matriz de carreras con PostgreSQL **descartable y autorizado**:
mismo usuario y ejemplar, usuarios/ejemplares independientes, expiry/cancel,
cierre/mora, publicación/recurso y sanción duplicada; medir locks/esperas reales.
No usar conexiones por defecto, Neon ni migraciones en esta verificación.
