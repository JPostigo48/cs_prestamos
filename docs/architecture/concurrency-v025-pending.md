# Concurrencia v0.2.5: protocolo local y validación pendiente

Se conserva esta ruta para los enlaces existentes. El protocolo granular **está implementado como candidato en `develop`**, no acreditado con PostgreSQL/Neon. Ver [decisión](performance-v025.md) y [gate](../development/performance-v025-verification.md).

## Orden de adquisición y escritura

La unidad de trabajo adquiere primero la guardia de administración compartida (advisory lock transaccional), después la publicación compartida de reglas, versiones y términos **antes de bloquear filas o disparar FK** cuando lee política; a continuación bloquea el titular, categorías y recursos en `FOR SHARE` si solo lee asociaciones (o `FOR NO KEY UPDATE` si escribe esos padres) y los ejemplares concretos en `FOR NO KEY UPDATE`. No queda barrera global de las tres tablas de inventario. La consulta de descubrimiento de reservas confirmadas y sus ejemplares precede al scope; se revalidan IDs y asociaciones después de adquirirlo y se aborta si cambian. Los escritores que no leen publicación (p. ej. ciertas cancelaciones y administración) no toman su lock: mantienen guardia → filas. En creación de reserva, el lock `FOR SHARE` de settings se adquiere **después** del scope de ejemplares y antes de calcular el plazo; el editor usa `FOR UPDATE` sobre esa fila. Las operaciones de titular solo pueden omitir padres cuando no tocan ejemplares.

El titular se serializa mediante actualización/lock de su fila antes del descubrimiento de confirmadas; no se amplía el conjunto de ejemplares tras bloquear padres. Las reservas, préstamos, sanciones y episodios se consultan o actualizan después de la adquisición correspondiente. Si cambian el conjunto, la asociación recurso–categoría o ejemplar–recurso, abortar y redescubrir en una transacción nueva. El reintento de unidad de trabajo es acotado y únicamente ante error transitorio del callback **tras rollback confirmado**; ni errores de esquema/negocio, ni `COMMIT` incierto, ni un lock `NOWAIT` traducido a contención autorizan replay ciego. En cierre, el replay por idempotencia y la comparación de actor/hash se revalidan después de esperar el scope; no se cambia la semántica del deadline.

Excepciones de orden: borrado de categoría toma guardia **exclusiva** antes de filas y `LOCK TABLE ... NOWAIT` adicional para referencias JSON/texto sin FK. Los writers sistemáticos/seed de publicación toman `SHARE ROW EXCLUSIVE` antes del DML; la lectura `SHARE` es compatible con otras lecturas y espera al publicador. Ninguno de estos locks debe adquirirse después de filas protegidas por el mismo protocolo. El editor de settings usa exclusión de fila; la reserva usa SHARE para permitir otras reservas simultáneas. Las señales de expiración, mora y scheduler se entregan después de confirmar; un rollback no emite señales. La expiración B/idempotencia no convierte un fallo de confirmación incierta en operación reintentable.

No hay mutex global de inventario, polling en reposo ni coordinación entre instancias del heap. La raíz de salud devuelve 503 cuando el scheduler es irrecuperable, sin consultar SQL; retirar la instancia y reiniciar ordenadamente. No solapar instancias del scheduler: el heap es local y la deduplicación/locks no son coordinación distribuida.

## Matriz de cruces (dobles offline; no carreras reales)

| Cruce | Qué acredita el doble | Por validar en PostgreSQL aislado |
| --- | --- | --- |
| Mismo titular y ejemplar | Orden, revalidación de confirmadas, exclusividad del ejemplar e idempotencia bajo transacciones simuladas. | Dos conexiones simultáneas y resultado único. |
| Titulares y ejemplares disjuntos | Conjuntos de IDs parametrizados, padres en SHARE y ausencia de bloqueo global en el SQL generado. | Paralelismo físico, esperas y ausencia de bloqueo cruzado. |
| Expiración frente a cancelación | Transición condicionada, relectura tras scope y señal postcommit en dobles. | Carrera de dos transacciones y efectos exactamente una vez. |
| Cierre frente a mora | Revalidación después de espera, replay/actor/hash y cierre idempotente en dobles HTTP. | Intercalación real con mora y orden de commit. |
| Publicación frente a recurso | Modo SHARE del lector y exclusión del publicador, captura histórica y orden de adquisición en SQL simulado. | Bloqueos de tabla/filas, FK y ausencia de deadlock con dos sesiones. |
| Sanción duplicada | Revalidación de titular, política y efectos condicionados en dobles. | Conflictos reales y efectos únicos bajo simultaneidad. |

Los dobles verifican contratos, modos y revalidación; **no** representan dos conexiones PostgreSQL, ni tiempos, throughput o p50/p95. Validación experimental con BD PostgreSQL/Neon descartable y autorizada, fixtures propios y matriz de seis cruces permanece fuera del alcance de este cierre; no conectar BD, sembrar ni migrar por defecto.
