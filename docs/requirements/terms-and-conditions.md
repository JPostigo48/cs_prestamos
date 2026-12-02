# Términos y condiciones de uso del sistema de préstamos universitarios

Estas condiciones explican a quienes utilizan CS Préstamos sus obligaciones y las consecuencias de cada incumplimiento. Las cifras indican la línea base documental; antes de operar se muestra la publicación aplicable. Los requisitos de implementación y las limitaciones de compatibilidad se documentan por separado en [reglas de negocio](business-rules.md).

> **Revisión editorial para la aplicación v0.2.7:** la línea base de políticas fue revisada el 19 de octubre de 2026. La **versión 1 del registro de términos** es una publicación conservada distinta del número de versión de la aplicación; revisar esta página no publica ni modifica por sí mismo esa versión ni acredita aprobación institucional externa. Ante diferencias con una publicación ya aceptada, prevalece la versión conservada para la operación correspondiente.

## 1. Aceptación y vigencia

1. El sistema es para **estudiantes, docentes y personal administrativo con vinculación vigente con la EPCC**. La cuenta es personal e intransferible.
2. La solicitud de registro requiere identificación, correo institucional **@unsa.edu.pe** y prueba de vinculación. Los estudiantes presentan carné o constancia de matrícula; docentes y administrativos, constancia de trabajo, designación vigente u otra prueba admitida. El personal verifica la evidencia antes de aprobar. Un documento ilegible o vencido puede rechazarse con motivo y corregirse; no equivale por sí solo a falsificación deliberada.
3. El usuario protege sus credenciales y comunica usos no autorizados. El acceso con Google institucional **no está habilitado actualmente**; si se habilita, no sustituirá la revisión ni aprobará cuentas automáticamente.
4. El usuario debe aceptar la **versión vigente** de estos términos al registrarse. Si los términos cambian, deberá aceptar expresamente la nueva versión **antes de realizar otra reserva o préstamo**. Mientras tanto podrá ingresar para consultar su información e historial, si su cuenta continúa habilitada.
5. La aceptación personal de una versión registra su fecha y hora. La preparación administrativa de la publicación inicial no constituye aceptación por una persona; las versiones y aceptaciones anteriores se conservan.
6. Las reglas de sanción publicadas y conservadas al confirmar la reserva determinan las consecuencias de esa operación. Su configuración y sus antecedentes pueden consultarse en el sistema según los permisos correspondientes.

## 2. Obligaciones del usuario

- Utilizar correctamente los recursos, sin emplearlos con fines de lucro ni ceder el ejemplar o la cuenta a terceros.
- Revisar el recurso recibido y conservar sus componentes; comunicar las incidencias al operador.
- Devolver el **mismo ejemplar** en la fecha/hora establecida y con todas sus piezas.
- Responder por daños, pérdida o robo detectados durante el periodo de asignación, sujetos a verificación y posibilidad de apelación.
- Usar los electrónicos **únicamente dentro de la universidad**: no pueden retirarse del campus.
- Presentarse a recoger la reserva dentro de la ventana indicada al reservar (espera inicial configurable de **30 minutos**).
- Reconocer que el desgaste normal por uso correcto no constituye por sí solo una falta sancionable; debe distinguirse de daños atribuibles al uso indebido.

## 3. Categorías, duración y acceso

La duración máxima pertenece a la categoría, no a cada recurso. El plazo concreto se informa antes de confirmar la reserva.

| Categoría | Plazo máximo de préstamo | Condición de uso | Niveles admitidos inicialmente | Penalización de referencia para recompensa |
| --- | --- | --- | --- | ---: |
| Electrónicos | **8 horas desde la recogida**; duración configurable positiva y menor de 24 h | **Solo dentro del campus autorizado** | Excelente y Confiable | 30 puntos |
| Libros | **14 días** | Conforme al préstamo autorizado | Excelente, Confiable y En observación | 10 puntos |
| Deportes | **2 días** | Conforme al préstamo autorizado | Excelente, Confiable y En observación | 10 puntos |

Los plazos se cuentan desde la recogida efectiva. Se muestran horas en la zona de **Lima, Perú**. La hora elegida debe estar dentro del horario de atención habilitado, inicialmente configurable; el usuario puede consultarlo antes de reservar. Un día de suspensión equivale a 24 horas continuas.

### Confianza y límites simultáneos

- Cada cuenta aprobada inicia con **75 %** y se clasifica según los rangos de [modelo de confianza](trust-model.md): **Excelente 75 ≤ confianza ≤ 100**, **Confiable 50 ≤ confianza < 75**, **En observación 25 ≤ confianza < 50**, **Crítico 0 ≤ confianza < 25**.
- Cada categoría autoriza los niveles indicados en la tabla; **Crítico** no accede inicialmente a ninguna de las tres categorías. El administrador puede cambiar la configuración para versiones futuras.
- Cada **estudiante puede mantener una sola operación abierta en total**: reserva CONFIRMADA o préstamo ACTIVO; no puede confirmar otra reserva hasta cerrar esa operación.
- Los **docentes y administrativos no tienen un límite numérico general de reservas confirmadas o préstamos activos**; continúan sujetos a disponibilidad, nivel permitido, sanciones y otras reglas.
- Los permisos de operador o administrador no exoneran de las condiciones al solicitar recursos para uso personal.

## 4. Reservas y recogida

Todo préstamo empieza por una reserva, incluso si la recogida es inmediata. Se elige un ejemplar disponible y una hora igual o posterior a la actual dentro del horario habilitado; desde la confirmación, el ejemplar queda reservado para esa operación.

- La recogida está permitida desde la hora pactada **hasta el límite de espera indicado, inclusive**. Antes no se entrega. La espera inicial es de 30 minutos y puede cambiar para reservas nuevas.
- Puede cancelarse sin penalización hasta el final de la ventana si la reserva sigue confirmada. Una reserva vencida sin recogida ni cancelación válida puede producir una inasistencia según la política aplicable.
- Antes de entregar se revisan identidad, elegibilidad, restricciones y estado del ejemplar. Si al vencer el plazo no puede acreditarse la elegibilidad, la reserva se cierra como vencida y se libera el ejemplar sin descuento de confianza. Una restricción o bloqueo institucional acreditados al plazo cancelan la reserva y liberan el ejemplar sin inasistencia. Las sanciones ya registradas y acreditadas se conservan.
- Si se publican nuevos términos, deberán aceptarse dentro de la ventana para recoger; ello no amplía el plazo. Un ejemplar indisponible se cancela con motivo y sin penalizar al usuario; no se sustituye sin informarle.
- El préstamo comienza al recoger. Sin recogida no hay devolución ni recompensa; cancelaciones y vencimientos permanecen en el historial.

### Regla R-RES: inasistencia a una reserva

La publicación aplicable a la reserva determina la escala. En la línea base se cuenta la inasistencia actual más las anteriores **no absueltas** del mismo titular cuyo vencimiento ocurrió en los **30 días móviles anteriores** (extremo inicial excluido); los vencimientos simultáneos se ordenan por ID. Se aplica **una sola variante y una sola sanción por reserva**: primera −2, segunda −3, tercera y siguientes −5 puntos, **sin suspensión**. Las reservas legadas mantienen exclusivamente la variante acreditada por su publicación histórica: nunca se les aplica retroactivamente esta escala. Una cancelación válida, administrativa o por impedimento acreditado al plazo no genera inasistencia. Si la política o la inasistencia no puede acreditarse, la reserva se cierra como vencida, se libera el ejemplar y no se aplica descuento ni se genera una sanción retrospectiva automática.

| Inasistencia durante los últimos 30 días | Gravedad | Descuento | Días de suspensión |
| --- | --- | ---: | ---: |
| Primera | Leve | −2 puntos | 0 |
| Segunda | Moderada | −3 puntos | 0 |
| Tercera y siguientes | Grave | −5 puntos | 0 |

## 5. Regla R-TAR: devolución tardía

**No existe tolerancia de entrega.** Cualquier instante posterior al límite informado es retraso. La gravedad aumenta según la categoría y el tiempo transcurrido; los procesos automáticos pueden registrar el efecto después del instante efectivo, sin alterar el umbral aplicable.

**Una misma tardanza se agrava, no se multiplica.** Cuando supera un nuevo umbral, su consecuencia total cambia de leve a moderada o grave. La actualización registra el ajuste de puntos y de plazo, pero **no crea tres descuentos completos por el mismo retraso**. Las faltas de tipos distintos sí se acumulan.

Los porcentajes de las tablas se expresan en **puntos porcentuales de confianza** (−10 puntos significa, por ejemplo, pasar de 75 % a 65 %).

### Electrónicos

| Tiempo de retraso (sin tolerancia) | Gravedad | Penalización total | Suspensión total |
| --- | --- | ---: | ---: |
| Más de 0 y hasta 1 hora | Leve | **−10 puntos** | **7 días** |
| Más de 1 y hasta 3 horas | Moderada | **−20 puntos** | 15 días |
| Más de 3 horas | Grave | **−30 puntos** | **30 días** |

### Libros

| Tiempo de retraso | Gravedad | Penalización total | Suspensión total |
| --- | --- | ---: | ---: |
| Más de 0 y hasta 24 horas | Leve | **−10 puntos** | **7 días** |
| Más de 24 y hasta 72 horas | Moderada | −15 puntos | 14 días |
| Más de 72 horas | Grave | −20 puntos | 30 días |

### Deportes

| Tiempo de retraso | Gravedad | Penalización total | Suspensión total |
| --- | --- | ---: | ---: |
| Más de 0 y hasta 3 horas | Leve | **−10 puntos** | **7 días** |
| Más de 3 y hasta 12 horas | Moderada | −15 puntos | 14 días |
| Más de 12 horas | Grave | −20 puntos | 30 días |

### Aplicación automática y escalamiento

La tardanza se detecta sin depender de la inspección física. Si cruza otro umbral, solo se aplica **la diferencia** necesaria hasta la consecuencia total. La devolución o la pérdida/robo confirmados detienen el escalamiento: no se vuelve a descontar lo ya aplicado ni se finge una devolución del ejemplar perdido.

**Ejemplo:** un electrónico pasa por −10, luego alcanza un total de −20 y finalmente −30. Los cargos incrementales son 10 + 10 + 10 = **30**, y su suspensión corresponde a **30 días en total** por esa tardanza, no a 7 + 15 + 30.

## 6. Regla R-DAN: daño o piezas faltantes

Al devolver, el personal comprueba si el ejemplar y sus accesorios están completos y registra cualquier daño. Su clasificación se apoya en los criterios siguientes, previa comprobación de las circunstancias.

**Desgaste normal** por uso correcto no genera falta. La gravedad se determina según el daño real y no simplemente por el valor comercial del artículo. Si el operador identifica distintos daños que pertenecen al **mismo incidente de devolución**, debe evitar duplicar una misma falta por descripciones equivalentes; si son incumplimientos independientes, se registran con su propia evidencia.

### Electrónicos

| Gravedad | Ejemplos orientativos | Penalización | Suspensión |
| --- | --- | ---: | ---: |
| Leve | Rayón o daño estético atribuible a uso indebido, sin afectar funcionamiento | −10 puntos | 7 días |
| Moderada | Daño funcional reparable, accesorio esencial dañado o pieza faltante recuperable | −30 puntos | 30 días |
| Grave | Equipo inutilizable o daño crítico | **Confianza a 0 %** | **Bloqueo indefinido**, sujeto a resolución interna o apelación aceptada |

### Libros

| Gravedad | Ejemplos orientativos | Penalización | Suspensión |
| --- | --- | ---: | ---: |
| Leve | Una línea pintada, pequeño subrayado o marca aislada atribuible a mal uso | **−10 puntos** | **7 días** |
| Moderada | Varias páginas intervenidas o daño reparable relevante | −20 puntos | 15 días |
| Grave | Varias hojas rotas o arrancadas, mojado severo o libro inutilizable | −30 puntos | 30 días |

### Deportes

| Gravedad | Ejemplos orientativos | Penalización | Suspensión |
| --- | --- | ---: | ---: |
| Leve | Deterioro superficial atribuible a uso indebido que no afecta el uso | **−10 puntos** | **7 días** |
| Moderada | Daño funcional reparable o accesorio incompleto | −20 puntos | 15 días |
| Grave | Rotura importante o pérdida de utilidad del artículo | −30 puntos | 30 días |

### Estado posterior a la devolución

Un ejemplar que necesita inspección, reparación o reposición permanece fuera de circulación hasta que se verifique que vuelve a estar apto.

## 7. Regla R-PER: pérdida o robo

La pérdida o robo confirmado cierra el préstamo por incidencia y deja el ejemplar fuera de circulación, sin recompensa ni devolución ficticia. Conserva la tardanza ya causada y detiene su escalamiento; no duplica una falta de daño por el mismo hecho. Constituye un **incumplimiento independiente**:

- Se registra la incidencia, el usuario, ejemplar, fecha, responsable de registro y evidencia disponible.
- El porcentaje de confianza del usuario pasa directamente a **0 %**, independientemente del valor anterior.
- Queda **bloqueado indefinidamente** para nuevos préstamos y reservas hasta que los responsables resuelvan el incidente por vía interna o se acepte una apelación de la sanción.
- El sistema **no fija automáticamente un pago, valor de reposición o acuerdo económico**, pues la solución material se tratará con los encargados institucionales.
- Si antes había 42 % de confianza, llevarla a cero descuenta realmente 42 puntos, no 100.
- Si concurren otros incumplimientos independientes, todos se registran y se mantienen sus consecuencias, sin bajar la confianza por debajo de cero.

## 8. Acumulación de sanciones

Cuando hay **faltas independientes**, se registran todas y sus consecuencias se acumulan. Por ejemplo, retraso grave de un electrónico (−30, 30 días) y daño moderado del mismo ejemplar (−30, 30 días) generan **dos incumplimientos y 60 puntos de descuento**, y **60 días consecutivos** de suspensión, sujetos al mínimo de confianza de 0.

Las suspensiones temporales por faltas independientes se cumplen consecutivamente; en igualdad de fecha de registro se emplea un orden estable. Un día son 24 horas continuas.

- Una suspensión futura está PROGRAMADA; en su intervalo [inicio, fin) está ACTIVA; al terminar está FINALIZADA. PROGRAMADA no bloquea por sí sola, pero la cadena iniciada mantiene la restricción mediante su tramo ACTIVO.
- El descuento se aplica al registrar, aunque la suspensión sea futura. Si la falta tiene cero días, queda FINALIZADA tras registrar el descuento, sin bloqueo artificial.
- Un procesamiento posterior no añade días ya transcurridos al tiempo de suspensión realmente debido.
- Escalar aumenta solo la diferencia nominal de puntos y de duración total. Si su suspensión no terminó, se amplía su tramo y desplaza los siguientes; si terminó, solo la duración adicional se añade al final de la cola. Nunca vuelve a consumirse tiempo ya cumplido.
- Absolver deja la sanción ABSUELTA, elimina su tiempo restante y adelanta las siguientes desde la resolución, sin devolver días transcurridos ni cancelar otras faltas. Toda reprogramación conserva fechas anteriores y motivo.
- Un bloqueo indefinido comienza inmediatamente y coexiste con las temporales, sin pausar sus días. Al levantarlo siguen vigentes los tramos temporales no cumplidos.
- Cada descuento se limita a la confianza disponible; los puntos que no se pudieron descontar al llegar a cero no se cobran después.

### Infracciones disciplinarias directas

Un administrador puede registrar las siguientes infracciones cuando los hechos estén acreditados, con fundamento y evidencia disponible. No requieren que exista un préstamo o reserva asociado; una mera sospecha, un error documental no deliberado o ser víctima de acceso no autorizado no constituyen por sí solos una infracción. No se sanciona dos veces un mismo hecho con descripciones equivalentes; las faltas independientes sí se acumulan. Estas reglas se encuentran disponibles **desde las versiones que las publicaron**, sin aplicación retroactiva de consecuencias nuevas o más gravosas. Si no puede acreditarse la política aplicable al hecho, se requiere revisión antes de sancionar. Todas admiten apelación.

El registro administrativo exige fecha y hora acreditadas del hecho con zona, fundamento y referencia interna única del incidente/evidencia. Esa fecha permanece en el incumplimiento; el inicio de la suspensión se calcula al registrar. Este formulario solo admite hechos desde la publicación actualmente verificable con la versión seleccionada: el modelo no acredita una cronología completa de versiones anteriores y los hechos anteriores se rechazan, no se reclasifican con la versión de hoy. Repetir el mismo ID de incidente para el mismo titular se rechaza incluso con otra clave o clasificación; no se presume identidad semántica entre IDs diferentes.

#### Regla R-SUP

Suplantar deliberadamente la identidad de otra persona: **−50 puntos y 90 días** de suspensión.

#### Regla R-FAL

Presentar deliberadamente documentación falsificada: **confianza a 0 % y bloqueo indefinido**. Una solicitud aún no aprobada puede rechazarse; un descuento de confianza exige una cuenta a la que se pueda imponer la sanción.

#### Regla R-CUE

Ceder voluntariamente la cuenta a terceros: **−30 puntos y 30 días** de suspensión.

#### Regla R-CES

Ceder sin autorización un ejemplar a terceros: **−20 puntos y 15 días** de suspensión.

#### Regla R-LUC

Utilizar recursos para fines de lucro contrarios a las condiciones del servicio: **−30 puntos y 30 días** de suspensión.

#### Regla R-USO

Utilizar un recurso fuera del ámbito autorizado o de manera indebida acreditada, distinta de un daño material sancionado por el mismo hecho: **−30 puntos y 30 días** de suspensión. Los electrónicos no pueden salir del campus autorizado.

## 9. Recompensa por devolución puntual y sin faltas

Un préstamo devuelto **antes o justo en su fecha/hora límite**, con artículo **completo, sin daño indebido y sin otra incidencia**, concede una sola recompensa de confianza: **10 % de la penalización de referencia de su categoría**, con máximo de 100 %.

| Categoría | Referencia | Recompensa |
| --- | ---: | ---: |
| Electrónicos | 30 puntos | **+3 puntos** |
| Libros | 10 puntos | **+1 punto** |
| Deportes | 10 puntos | **+1 punto** |

Esta referencia es configurable y versionada por categoría. No se otorgan puntos por recoger una reserva, por devolver tarde ni por devolver un artículo dañado.

## 10. Sanciones, apelaciones y autoridad

- El **operador** comprueba entregas, devoluciones e identidad. La **tardanza** puede registrarse automáticamente. El **administrador** puede además administrar políticas, aplicar sanciones directas, resolver apelaciones y gestionar bloqueos institucionales.
- El usuario puede consultar el motivo, la consecuencia y el historial de sus sanciones conforme a los permisos correspondientes.
- El titular puede presentar **una apelación por sanción** PROGRAMADA o ACTIVA, o durante 30 días desde su finalización; en faltas sin suspensión, desde su registro. Debe aportar motivo.
- La apelación usa EN_REVISION, ACEPTADA o RECHAZADA. EN_REVISION no suspende efectos y debe resolverse aunque la sanción termine durante la revisión.
- Solo un administrador la resuelve con fundamento y resultado. No se promete un plazo de resolución o aviso automático no acreditado. El paso del tiempo no produce absolución automática.
- Si se **rechaza**, la sanción continúa sin otra apelación para ese mismo registro.
- Si se **acepta**, se registra la absolución, se elimina la restricción originada por esa sanción y se **devuelve el descuento de confianza efectivamente aplicado por ella**, sin exceder 100. Otras sanciones independientes siguen vigentes.
- Los descuentos, absoluciones y restituciones se registran como hechos separados; **no se eliminan ni sobrescriben registros históricos**.

### Bloqueo administrativo por falta de elegibilidad

Si se pierde la vinculación institucional o no se acredita la matrícula o elegibilidad exigida, el administrador puede bloquear nuevas reservas y recogidas con motivo registrado. **No es una sanción disciplinaria ni reduce la confianza.** El bloqueo no cancela de inmediato las reservas confirmadas: si sigue acreditado al plazo de recogida, se cancelan sin inasistencia conforme a la sección 4. Los préstamos activos mantienen sus obligaciones y pueden devolverse. El usuario puede aportar documentación para solicitar el levantamiento; levantar el bloqueo no reactiva reservas canceladas ni borra sanciones independientes.

## 11. Notificaciones

La aplicación permite consultar información y comunicaciones del servicio cuando estén disponibles. **No se promete en esta versión el envío automático por correo, SMS ni otros canales externos**, ni avisos de apelación en un plazo determinado.

## 12. Publicación y aceptación de nuevas versiones

Los administradores autorizados pueden publicar condiciones modificadas como una nueva versión; las publicaciones y aceptaciones anteriores no se reescriben. Las condiciones de una reserva se conservan al confirmarla. Las sanciones directas se aplican conforme a la versión publicada que pueda acreditarse para el hecho, sin atribuir al registro capacidad de reconstruir todas las versiones pasadas si faltan referencias.

La publicación de una nueva versión exige aceptación **personal y expresa** antes de reservar o recoger nuevos préstamos. Mientras tanto, quien conserve acceso puede consultar su información y devolver préstamos activos. El alta administrativa inicial de condiciones no equivale a una aceptación personal.

## 13. Resolución interna y precisión operativa

### Cierre administrativo

El administrador verifica recuperación, reparación o reposición con los encargados y fundamenta el cierre de un bloqueo indefinido. No se impone automáticamente importe económico.

Este cierre **no absuelve ni restituye confianza**. Un usuario en Crítico o con otra restricción sigue sin acceso a reservas. No hay recuperación automática ni excepción administrativa al nivel de confianza. Una apelación aceptada sí restituye el descuento efectivo de su sanción. Si ya estaba EN_REVISION debe resolverse aun después del cierre. Una sanción absuelta deja de escalar; la absolución no modifica por sí sola la condición física del ejemplar.

### Identidad y acceso

El correo institucional debe ser único y verificable. La aceptación personal durante la solicitud de registro es distinta de la publicación administrativa; la revisión del personal determina la aprobación.

Quien pueda iniciar sesión puede consultar estado, historial y apelaciones aunque no esté habilitado para reservar. Sanciones, confianza o términos nuevos pendientes de aceptación no impiden devolver ni reportar incidencias.

### Tiempo, políticas y cálculo

- Los horarios se muestran en la zona de **Lima, Perú**. Un día son 24 horas continuas; los plazos empiezan al recoger.
- Los plazos y consecuencias mostrados al confirmar una reserva se conservan para ella; al recoger se revisan nuevamente elegibilidad personal y aceptación vigente. Si falta evidencia histórica para una restricción, se deriva a revisión en vez de presumirla.
- Desactivar un recurso o ejemplar cancela reservas futuras sin inasistencia; los préstamos activos siguen admitiendo devolución.
- La confianza y sus ajustes se calculan con dos decimales, redondeo aritmético y límites de 0 % a 100 %. Una absolución devuelve una sola vez el descuento efectivamente aplicado por su sanción, sin alterar otras faltas.
- Para un mismo incidente de daño se aplica la mayor gravedad acreditada por el formulario y evidencia; descripciones equivalentes no se cobran dos veces. Faltas de tipos distintos mantienen su independencia.
- El usuario acepta las fechas mostradas antes de confirmar; no se desplaza automáticamente la devolución por fines de semana o feriados. No se permite alterar retrospectivamente horas de recogida o devolución para evitar consecuencias.

Estas reglas describen la línea base editorial para su publicación; una revisión de esta página no cambia por sí sola el historial de publicaciones, operaciones ni aceptaciones.
