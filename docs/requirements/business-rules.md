# Reglas de negocio

Las reglas de negocio expresan invariantes y restricciones del sistema de préstamos universitarios. Se complementan con los [requisitos funcionales](functional.md), el [modelo de confianza](trust-model.md) y las matrices versionadas de [términos y condiciones](terms-and-conditions.md).

**Estado:** requisitos técnicos de línea base para v0.2.7, no certificación de despliegue ni aprobación externa. Los importes publicables están en [términos](terms-and-conditions.md); la versión 1 del registro no es la versión de la aplicación.

## Usuarios y acceso

| ID | Regla |
| --- | --- |
| RN-01 | Solo pueden solicitar acceso estudiantes, docentes y personal administrativo con vinculación vigente con la EPCC. Para estudiantes se exige imagen de carné o constancia de matrícula y verificación por operador o administrador. |
| RN-02 | La cuenta es personal e intransferible. Google institucional no está habilitado actualmente; si se habilita, autenticar no sustituirá la aprobación ni la aceptación personal. |

## Inventario, reservas y préstamos

| ID | Regla |
| --- | --- |
| RN-03 | Todo préstamo nace de una reserva confirmada de un ejemplar DISPONIBLE; no se permite entrega sin reserva. |
| RN-04 | Cada ejemplar admite una sola operación abierta: reserva CONFIRMADA o préstamo ACTIVO. La confirmación bloquea la unidad inmediatamente. |
| RN-05 | Un recurso está disponible si y solo si al menos un ejemplar puede prestarse según su estado y los compromisos existentes. |
| RN-06 | La duración pertenece a la categoría y empieza al recoger: electrónicos 8 horas dentro del campus, libros 14 días, deportes 2 días. La duración electrónica configurable debe ser positiva y menor de 24 horas. |
| RN-07 | Para realizar un nuevo préstamo o reserva se verifica aprobación, vinculación vigente, términos aceptados, categoría autorizada por confianza, límites de simultaneidad y ausencia de restricciones activas. |
| RN-08 | Los recursos se utilizan cuidadosamente y se devuelven con sus componentes completos; el desgaste normal debido a un uso correcto no equivale automáticamente a daño sancionable. |
| RN-09 | Los recursos prestados no se destinan a fines de lucro ni se transfieren a otro usuario. |
| RN-10 | La pérdida, el robo o daño mientras un ejemplar está asignado deben registrarse, verificarse y someterse a las políticas vigentes; la solución material de incidentes graves se tratará con los encargados. |
| RN-11 | Todo ejemplar se devuelve dentro de la fecha y hora establecidas; esa fecha límite se conserva en el préstamo aunque luego cambie la configuración de la categoría. |
| RN-12 | **No existe tolerancia para devoluciones.** Una devolución posterior al límite genera una tardanza que el sistema detecta y clasifica automáticamente. |
| RN-13 | Un estudiante solo puede mantener una operación abierta en total: una reserva CONFIRMADA o un préstamo ACTIVO. Docentes y administrativos admiten varias sobre unidades distintas. |

## Confianza e incumplimientos

| ID | Regla |
| --- | --- |
| RN-14 | Toda cuenta aprobada inicia con **75 puntos de confianza**, dentro del intervalo cerrado [0, 100]. |
| RN-15 | Los cuatro niveles son: **Excelente** 75 ≤ confianza ≤ 100, **Confiable** 50 ≤ confianza < 75, **En observación** 25 ≤ confianza < 50 y **Crítico** 0 ≤ confianza < 25; se calculan a partir del porcentaje. |
| RN-16 | Cada categoría almacena sus niveles de confianza permitidos; inicialmente: electrónicos solo Excelente/Confiable, libros y deportes también En observación, ninguna de las tres para Crítico. |
| RN-17 | Una penalización depende de **regla, categoría, gravedad y versión**. La tardanza y el daño tienen grados leve, moderado y grave; pérdida/robo y falta de recojo son reglas diferentes. |
| RN-18 | Porcentajes, umbrales, días de suspensión y categorías permitidas proceden de políticas persistidas y versionadas, **no de constantes dispersas en el código**. |
| RN-19 | Una modificación de reglas no altera retrospectivamente el porcentaje, consecuencia ni versión aplicada a un incumplimiento histórico. |

## Administración de reglas y términos

| ID | Regla |
| --- | --- |
| RN-20 | Los administradores pueden crear, modificar, activar/desactivar y versionar reglas y términos sin cambiar código; cada versión aplicable debe conservarse de manera inmutable. |

## Sanciones y apelaciones

| ID | Regla |
| --- | --- |
| RN-21 | La suspensión temporal o indefinida procede de la **versión exacta de la regla**, categoría y gravedad aplicables. Se conserva el tiempo total de sanción aun cuando la regla cambie después. |
| RN-22 | Una sanción conserva usuario, incumplimiento, versión de regla, categoría, gravedad, responsable o proceso automático, inicio, fin o condición indefinida y confianza antes/después. |
| RN-23 | Las restricciones efectivas acreditadas impiden nuevas reservas y recogidas y no impiden devolver préstamos activos. El bloqueo institucional no cancela de inmediato las reservas confirmadas. Un impedimento acreditado al plazo cancela sin inasistencia y libera la ocupación; si elegibilidad o política al plazo no es acreditable, se registra VENCIDA con el motivo de inasistencia no acreditable, se libera la ocupación y no se aplica descuento. |
| RN-24 | Solo el titular puede apelar una vez por sanción PROGRAMADA o ACTIVA, o durante 30 días desde su finalización; para sanciones sin suspensión, desde su registro. La revisión no suspende efectos. |
| RN-25 | Solo una cuenta con rol **ADMINISTRADOR** puede resolver apelaciones y debe conservar fecha, decisión y fundamento; el administrador también posee los permisos del operador. |
| RN-26 | Una apelación aceptada absuelve **esa sanción**, levanta **su bloqueo** y restituye el **descuento efectivo de confianza asociado a ella**. Una apelación rechazada mantiene la consecuencia y no habilita una segunda apelación. |
| RN-27 | Sanciones, apelaciones y ajustes conforman un historial; los registros finalizados o absueltos no se sobrescriben ni eliminan. |
| RN-28 | Las nuevas versiones de reglas no modifican retroactivamente sanciones anteriores ni su duración, descuentos efectivos o referencias. |
| RN-29 | Cada apelación registra sanción, usuario, motivo, fechas, resultado, fundamento y administrador que la resolvió. |

## Reglas complementarias

| ID | Regla |
| --- | --- |
| RN-30 | Recogida desde la hora pactada hasta su plazo persistido inclusive. Espera y horario solo afectan nuevas reservas. Con inasistencia acreditada corresponde VENCIDA y una sola sanción por reserva: para la línea base, primera/segunda/tercera y posteriores inasistencias no absueltas del mismo titular dentro de 30 días móviles (extremo inicial excluido) descuentan 2/3/5 puntos, sin suspensión. Si no puede acreditarse, aplica RN-23. No cuentan cancelaciones válidas; las reservas legacy conservan la variante de su publicación sin escala retroactiva. Véase el [contrato de vencimiento](../architecture/reservation-expiry.md). |
| RN-31 | Un estudiante debe aportar al registrarse carné o constancia de matrícula; un **operador o administrador** valida la evidencia antes de aprobar la cuenta. |
| RN-32 | Si se habilita Google institucional `@unsa.edu.pe`, autenticar no equivaldrá a estar aprobado ni habilitado para préstamos. |
| RN-33 | Un administrador puede ejecutar todas las funciones del operador. `TipoUsuario` (estudiante, docente, administrativo) y `RolAcceso` (usuario, operador, administrador) representan dimensiones distintas. |
| RN-34 | La categoría conserva **duración máxima, niveles admitidos y penalización de referencia** para recompensa por puntualidad. |
| RN-35 | Una devolución puntual, completa y sin faltas concede una recompensa de **10 % de la penalización de referencia de la categoría**; el porcentaje final no supera 100. |
| RN-36 | La tardanza se detecta y clasifica automáticamente **sin tolerancia** y puede escalar de leve a moderada o grave según los umbrales de su categoría. |
| RN-37 | Para una misma tardanza, escalar implica ajustar **solo la diferencia** hasta la nueva consecuencia total; no se aplican tres sanciones completas por haber atravesado tres niveles. |
| RN-38 | El operador registra al recibir el ejemplar su estado y si sus componentes están completos, y selecciona justificadamente la gravedad del daño o faltantes entre las opciones de la política histórica mostrada. El sistema valida esa selección y su contexto y determina la falta y consecuencia según la política aplicable; no se permite ingresar importes o suspensiones arbitrarios. |
| RN-39 | Pérdida o robo es una regla distinta: la confianza se establece en **0 %** y el usuario se bloquea indefinidamente hasta resolución interna o apelación aceptada. |
| RN-40 | Daño grave de electrónico también establece confianza en **0 %** y bloqueo indefinido hasta resolución interna o absolución. |
| RN-41 | Las **faltas diferentes** se registran y sus descuentos y días de suspensión **se acumulan**; las suspensiones temporales se encadenan, sin solaparse. |
| RN-42 | Los cálculos se limitan a [0, 100] y registran por separado el importe configurado y el **descuento efectivamente aplicado**, para trazabilidad y posible restitución. |
| RN-43 | Una misma reserva VENCIDA por inasistencia no genera sanciones repetidas aunque el proceso automático se ejecute varias veces. La cancelación válida o administrativa no genera inasistencia. |
| RN-44 | Los términos se aceptan al registrarse; al publicarse una nueva versión, el usuario debe aceptarla antes de cualquier otra reserva o préstamo, aunque pueda seguir consultando sus datos. |
| RN-45 | Un recurso que ya aparece en el historial de préstamos **se desactiva**, no se elimina físicamente junto con sus referencias. |
| RN-46 | Las notificaciones se consultan **dentro de la aplicación**; no se establece en esta versión envío mediante correo, SMS u otros medios externos. |
| RN-47 | No se otorga recompensa a una devolución que genere cualquier falta, aunque se haya entregado dentro del plazo. |
| RN-48 | El sistema conserva las transiciones de una tardanza, los ajustes de gravedad y sus importes; el acto de devolver no vuelve a descontar una penalización ya aplicada. |
| RN-49 | La absolución de una sanción no cancela otras sanciones independientes; la restitución de confianza se registra como un nuevo hecho y no borra la deducción original. |
| RN-50 | La asignación del préstamo y la ocupación del ejemplar, y la absolución con restitución de confianza, requieren consistencia transaccional ante errores o reintentos. |

## Configuración vigente de sanciones

La política exacta se centraliza en [términos y condiciones](terms-and-conditions.md), no se replica en esta tabla. Sus matrices de tardanza, daño e inasistencia, junto con los plazos por categoría, son la configuración vigente y se modifican mediante nuevas versiones.

## Ciclo obligatorio y cierre

| ID | Regla |
| --- | --- |
| RN-51 | Reserva y préstamo son etapas vinculadas de una operación. RECOGIDA es terminal para la reserva; el préstamo ACTIVO mantiene el cupo hasta devolución o cierre por incidencia. |
| RN-52 | Cancelar antes o dentro de la ventana de recogida no genera sanción; después se aplica vencimiento. Las cancelaciones administrativas conservan motivo y no generan inasistencia. |
| RN-53 | La fecha límite es recogida efectiva más duración de categoría fijada al reservar. La política, categoría y recompensa conservadas no cambian retroactivamente. |
| RN-54 | El administrador finaliza el bloqueo indefinido por solución material acreditada, con motivo y evidencia, sin absolver ni restituir confianza. |
| RN-55 | Las faltas sin suspensión se finalizan tras el descuento y mantienen una ventana de apelación de 30 días desde su registro. |
| RN-56 | El bloqueo indefinido no pausa el transcurso de las suspensiones temporales. Al finalizarlo siguen aplicándose las temporales no cumplidas y el nivel de confianza. |
| RN-57 | La confianza usa dos decimales y redondeo aritmético, limitada a [0, 100]. Se registran importe nominal, importe efectivo y saldos antes/después. |
| RN-58 | La aceptación de términos al registrarse se vincula a la solicitud y después al usuario aprobado, sin exigir que ya exista una cuenta aprobada para aceptar. |

Los requisitos definen la versión normativa del producto; diagramas y código deben representar estas reglas, no redefinirlas.

## Contratos técnicos de operación y publicación

Los detalles siguientes se separan del texto de aceptación. La [arquitectura de publicaciones](../architecture/public-terms.md), el [contrato de inasistencia](../architecture/reservation-expiry.md) y la [integración de episodios](../architecture/loan-episodes-integration.md) clasifican implementación y límites históricos.

### Estados, snapshot y tiempo

- Reserva CONFIRMADA → RECOGIDA, CANCELADA o VENCIDA, terminales. Préstamo ACTIVO al recoger → FINALIZADO por devolución o CERRADO_POR_INCIDENCIA por pérdida/robo; mora es condición del préstamo ACTIVO. Ejemplar DISPONIBLE → RESERVADO → PRESTADO; solo retorna a DISPONIBLE si está apto y habilitado; si no, NO_DISPONIBLE. Reserva recogida y préstamo consumen un único cupo del estudiante; no hay préstamo PLANIFICADO independiente.
- Al confirmar se conservan duración, categoría, referencia de recompensa, publicación y reglas/matrices aplicables; fechaFin es recogida efectiva más duración conservada. Configuración posterior no reescribe el snapshot. Horario semanal y espera inicial de 30 minutos son configurables para reservas nuevas. Al recoger se verifica de nuevo elegibilidad y aceptación sin ampliar ventana.
- Instantes almacenados en UTC y presentados en America/Lima; recogida en [hora pactada, límite persistido] inclusive y mora estrictamente después de fechaFin. Un día equivale a 24 horas continuas. No desplazar plazos por feriados ni alterar fechas retrospectivamente.
- Cancelaciones válidas, indisponibilidad e impedimentos acreditados al plazo no causan inasistencia. Si no se puede acreditar elegibilidad o política al plazo, se cierra como VENCIDA sin descuento, se libera la ocupación y se conservan las sanciones completas ya acreditadas. Una reserva cerrada no se vuelve a encolar al reiniciar ni abre un proceso sancionador retrospectivo automático. Un fallo persistente de escritura puede dejar el cierre en reintento.

### Idempotencia, atomicidad y bloqueos

- Confirmar, recoger, cancelar, vencer y cerrar son transiciones condicionadas y atómicas; un reintento no duplica falta, descuento, recompensa o liberación. El cierre se deduplica por préstamo y **clave de solicitud** con actor/huella coherentes; esa clave no identifica globalmente todos los hechos de la misma naturaleza.
- Adquirir guardias de inventario/publicación antes de filas, luego usuario y préstamo, sin invertir orden. Transición, snapshot, inspección/evidencia, episodio, sanción, ajustes, calendario, recompensa, ejemplar y auditoría relacionados se confirman juntos o se revierten; no confirmar un cierre parcial tras error del motor.
- Vencimiento con inasistencia acreditada: una sola variante de la publicación aplicable conforme a RN-30. Las reservas sin referencia solo usan la publicación histórica acreditable al crearse, nunca reglas actuales. Una publicación legacy que solo acredita LEVE no autoriza escalones posteriores.

### Incumplimientos, confianza y auditoría

- Una mora por préstamo, con umbrales exclusivos al inicio y reconstrucción desde categoría histórica. Al escalar aplicar solo diferencias de objetivo nominal y duración total. Conservar instante efectivo del umbral distinto del registro tardío; devolución o pérdida confirmada detienen escalamiento y no repiten cargo.
- Daño: inspección de componentes y máxima gravedad acreditada del mismo incidente, sin duplicar descripciones equivalentes. Pérdida/robo: cierre sin devolución ni recompensa ficticias, conservando mora anterior. Ninguna de las dos rehabilita automáticamente el ejemplar.
- Faltas independientes acumulan descuentos y suspensiones consecutivas, ordenadas por registro y desempate por identificador. PROGRAMADA no bloquea por sí sola; ACTIVA sí; cero días queda FINALIZADA tras descuento. Una indefinida empieza inmediatamente y no pausa temporales. Ampliar tramo no terminado desplaza siguientes; si terminó, agregar solo diferencia al final. Absolver quita tiempo restante y adelanta siguientes desde resolución, sin devolver días cumplidos; conservar fechas anteriores/nuevas y motivo.
- Confianza: dos decimales, redondeo aritmético y [0, 100]. Conservar objetivo nominal, incremento, descuento efectivo y saldos; al establecer cero el efectivo es el saldo anterior. No cobrar posteriormente puntos truncados por saldo cero. Recompensa una vez por devolución puntual sin faltas, con referencia capturada; restitución una vez del descuento efectivo sin superar 100.
- Sanción: usuario, regla/versión, categoría, gravedad, responsable o proceso, fechas y efecto; ajustes y auditoría separados sin reescribir sanciones anteriores. **Límite actual:** la idempotencia por clave de solicitud de una directa no es unicidad global del hecho; fecha y evidencia no se persisten en el historial de ajustes. No presentar esos campos como ya disponibles allí.

### Apelaciones y aceptación

- Una apelación motivada por sanción PROGRAMADA/ACTIVA o hasta 30 días tras finalizar; sin suspensión, desde registro. EN_REVISION no suspende efectos; administrador resuelve con fundamento aunque termine durante la revisión. No se acredita SLA de 72 horas ni alertas automáticas. Rechazar mantiene efectos; aceptar ABSUELTA, levanta solo su restricción pendiente y restituye descuento efectivo una vez sin eliminar otras faltas. Cierre material administrativo de indefinida no absuelve ni repone confianza.
- Publicación nueva e inmutable para cambios aplicables; conservar versiones y aceptaciones previas. Vincular aceptación **personal** de registro a solicitud y, tras aprobar, al usuario: carga/publicación administrativa inicial no crea aceptación personal ficticia. Nuevas operaciones requieren aceptación vigente; devolución e incidencias siguen disponibles. El registro puede no acreditar versiones anteriores: no afirmar ejecución retroactiva ni reemplazar referencia ausente por puntero vigente. Las directas existen desde versiones que las publicaron.
