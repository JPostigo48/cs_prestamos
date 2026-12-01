# Reserva v0.2.5: regresión offline y protocolo de medición

**Corte de esta tabla:** referencia basal, no resultados finales del candidato. [Matriz final y gate de no promoción](../../../docs/development/performance-v025-verification.md). El arranque actual está en [server-lifecycle](../../src/server-lifecycle.ts), no en el punto de entrada mínimo.

Referencia: `575096030a19ff12411059bacf7c6dae7732a207`, Node 24.22.0, Vitest
4.1.11 y Vite 8.3.0 en Windows 11. Esta carpeta no es un punto de entrada de
la aplicación. **No se conectó a PostgreSQL/Neon.**

## Repetir la línea basal offline

Desde `backend`, en CMD, con las dependencias del lockfile ya instaladas:

```cmd
node --input-type=module -e "import { realpathSync } from 'node:fs'; import { join } from 'node:path'; import { pathToFileURL } from 'node:url'; const root=realpathSync.native('.'); process.chdir(root); delete process.env.DATABASE_URL; delete process.env.DIRECT_URL; const {startVitest}=await import(pathToFileURL(join(root,'node_modules/vitest/dist/node.js'))); const exclude=['**/*.e2e-spec.ts','**/*.integration.spec.ts','**/repair-copy-conditions.offline.spec.ts']; const v=await startVitest('test',[],{config:join(root,'vitest.config.offline.ts'),pool:'forks',run:true,maxWorkers:2,exclude},{root,envDir:false}); await v.close();"
```

Para cada suite focal, pasar su sufijo al siguiente comando (`copy-repair`,
`registration-offline` o `loans-offline`):

```cmd
node --input-type=module -e "import { startVitest } from 'vitest/node'; delete process.env.DATABASE_URL; delete process.env.DIRECT_URL; const v=await startVitest('test',[],{config:'vitest.config.'+process.argv[1]+'.ts',run:true,maxWorkers:2},{envDir:false}); await v.close();" copy-repair
```

Las invocaciones mantienen el alias y el [setup offline](../../test/setup-offline.ts:1)
de la suite amplia, o la protección propia de cada configuración focal. El
override de Vite impide su búsqueda de archivos de entorno y las variables de
conexión se eliminan solo del proceso de prueba; no se cambia el entorno del
usuario. Los comandos conservan el código de salida de Vitest.

| Configuración | Archivos aprobados / total | Pruebas aprobadas / total |
|---|---:|---:|
| [Offline amplia](../../vitest.config.offline.ts:1), sin reparación | 47 / 49 | 1259 / 1262 |
| [Reparación de ejemplares](../../vitest.config.copy-repair.ts:1) | 0 / 1 | 20 / 21 |
| **Backend Vitest offline, sin solapamiento** | **47 / 50** | **1279 / 1283** |
| [Registro](../../vitest.config.registration-offline.ts:1), solapa con la amplia | 7 / 7 | 98 / 98 |
| [Préstamos](../../vitest.config.loans-offline.ts:1), solapa con la amplia | 18 / 20 | 529 / 532 |
| Frontend, todos los tests de Node (no navegador) | 38 / 39 | 563 / 564 |

Typecheck: `npm run typecheck` desde cada paquete. Frontend: desde `frontend`,
`node --test "tests/*.test.mjs"`; el patrón no ejecuta scripts de navegador que
escriben capturas. El conteo de archivos frontend es de archivos de prueba; Node
reporta el resultado por caso de prueba.

- Con cwd `d:/…`, [ajustes de reserva](../../src/modules/system/domain/reservation-settings.spec.ts:24)
  obtuvo cero pruebas y un error al acceder a la configuración de Vitest en
  `forks`. Cambiar solo a `vmThreads` permitió 33/33, pero la amplia acumuló
  15 fallos en confianza y un error de carga en reparación. El doble clona fechas
  con [structuredClone](../../test/helpers/in-memory-prisma.ts:32) y la prueba
  [discrimina el tipo por identidad de realm](../../test/trust-contracts.spec.ts:239);
  una sonda con Node VM reprodujo el rechazo de una fecha clonada en otro realm.
  Canonicalizar solo la opción de raíz no bastó: cambiar también el cwd antes de
  importar Vitest por ruta canónica recuperó `forks` y 63/63 entre confianza y
  ajustes. No fue necesario modificar configuración ni pruebas existentes.
- Fallos basales: dos [proyecciones HTTP 503](../../test/loan-schema-http.offline.spec.ts:58)
  cuyo presentador devuelve texto genérico; [reserva con fallo inyectado](../../test/loans-contracts.spec.ts:714)
  que espera 409 y obtiene 500; [comparación de fuente en reparación](../../test/repair-copy-conditions.offline.spec.ts:213)
  que espera LF pero lee CRLF en Windows (índice LF, checkout CRLF); y
  [política frontend de historial](../../../frontend/tests/real-integration.test.mjs:54),
  que espera acceso solo para `USUARIO` y recibe permitido en otro rol.
- No se ejecutaron [integración](../../vitest.config.integration.ts:1)
  ([inventario](../../src/modules/inventory/infrastructure/persistence/prisma/prisma-inventory.repository.integration.spec.ts),
  [usuarios](../../src/modules/users/infrastructure/persistence/prisma/prisma-users.integration.spec.ts))
  ni [E2E](../../vitest.config.e2e.ts:1) de
  [inventario](../../test/inventory.e2e-spec.ts), [préstamos](../../test/loans.e2e-spec.ts)
  o [usuarios](../../test/users.e2e-spec.ts): conectan/aplican efectos de BD.
  El [smoke E2E](../../test/app.e2e-spec.ts:15) sustituye Prisma y vencimientos,
  pero también quedó fuera por alcance; no se clasifica como escritura real.

## Medidor y prueba simulada

Desde `backend`:

```cmd
node --test scripts/benchmarks/reservation-meter.test.mjs
```

El [medidor](reservation-meter.mjs:21) intercepta **una sola capa**, la entrada
de consultas del cliente físico de `pg`, no la del pool ni la del repositorio.
Cuenta llamadas intentadas, incluidas las que fallen o se reintenten. Cada
invocación de consulta cuenta una vez; no es un conteo de mensajes del protocolo,
round trips, sentencias dentro de un lote, triggers, transacciones implícitas
del servidor ni lecturas de cada lote de un mismo cursor. La clasificación lee
solo el prefijo del texto en memoria; no guarda ni devuelve SQL, argumentos,
headers, cuerpos, excepciones originales ni identificadores. Los resultados
contienen solo estado HTTP, milisegundos y contadores. Un query object sin texto
reconocible incrementa `unclassified`; no tratar ese conteo como SQL verificado.

`begin`, `commit`, `rollback`, `rollbackTo`, `savepoint`, `releaseSavepoint` y
`setTransaction` son control/configuración transaccional; `lock` y `otherSql`
son consultas y demás comandos no clasificados como control, incluidos sondeos
de esquema. `driverCalls` incluye todos los anteriores y `unclassified`. No
interpretar `begin` como número de transacciones de negocio: puede incluir la
protección de cursores del driver y reintentos. La clasificación se limita a
comandos directos con prefijos conocidos; no es un parser SQL.

La [prueba de loopback](reservation-meter.test.mjs:25) usa el mismo driver
instalado de Prisma Postgres (8.0.0-rc.11, con pg 8.22.0) con pool y transporte
simulados. El driver construye el cursor y emite sus propios comandos:

| HTTP simulado | Llamadas | BEGIN | COMMIT | ROLLBACK | Bloqueos | Otro SQL |
|---|---:|---:|---:|---:|---:|---:|
| 201 | 7 | 2 | 2 | 0 | 1 | 2 |
| 409 | 7 | 2 | 1 | 1 | 1 | 2 |

La [segunda prueba](reservation-meter.test.mjs:81) verifica el consumo completo
del cuerpo, el rechazo del solapamiento, el redactor de errores y otros
comandos de control. **No son muestras de la reserva de producto** ni validan
latencia, bloqueos, planes o persistencia de un servidor PostgreSQL.

## Ventanas a comparar: basal y posterior

1. **Principal: POST de reserva** al [controlador autenticado](../../src/modules/loans/presentation/controllers/loans.controller.ts:172),
   con la identidad de la sesión y el cuerpo de [creación de reserva](../../../frontend/src/modules/loans/api/reservations-api.ts:56).
   Medir desde antes de iniciar la llamada HTTP hasta consumir todo el cuerpo:
   incluye transporte cliente↔Nest, parser, guard/autenticación y consultas
   asociadas, validación, caso de uso, SQL, espera del pool, serialización y
   descarga del cuerpo. No incluye login previo, precarga/arranque, montaje del
   diálogo, renderizado, GET de verificación tras resultado incierto o refrescos.
   Usar una sola petición sin seguir redirecciones ni reintentar en el cliente.
2. **Fases de UI, por separado**: [detalle](../../../frontend/src/modules/inventory/pages/ResourceDetailPage.vue:24)
   carga recurso, ejemplares, accesorios y consultas del titular (reservas e
   historial para la vista de usuario); [abrir](../../../frontend/src/modules/inventory/pages/ResourceDetailPage.vue:80)
   refresca operación actual y el [diálogo](../../../frontend/src/modules/loans/components/ReservationDialog.vue:36)
   lee horario. Tras confirmar, [actualización y cierre](../../../frontend/src/modules/inventory/pages/ResourceDetailPage.vue:127)
   pueden volver a leer operación actual y stock. En cada versión, registrar
   peticiones efectivas por fase (método, plantilla de ruta, estado, duración)
   y tiempo de la fase en navegador, desde el evento hasta que la vista esté
   lista. No inferir cardinalidad fija: hay paralelismo, deduplicación y cambios
   según foco/navegación. No sumar tiempos de peticiones paralelas como si fueran
   tiempo de usuario. Sin HAR, trazas con payload, URL completa, JWT ni capturas.
   Si se mide SQL de un GET, hacerlo en una repetición serial aparte; el medidor
   no atribuye SQL a solicitudes HTTP solapadas. No combinar con el POST en una
   cifra etiquetada como si fuera una sola petición.

Poner `ESTUDIANTE` y `DOCENTE` (no estudiante) bajo el mismo rol `USUARIO`, con
cuenta habilitada, vinculación y términos vigentes, sin operaciones abiertas,
con la misma política y tipos autorizados, ejemplar disponible y hora futura
dentro de horario. Esperar 201 y el mismo efecto de negocio. El [caso de uso](../../src/modules/loans/application/use-cases/create-reservation.use-case.ts:19)
revisa la operación abierta solo para estudiantes, además de la elegibilidad,
términos y disponibilidad para ambos. El [repositorio](../../src/modules/loans/infrastructure/persistence/prisma/prisma-reservation.repository.ts:205)
verifica esquema, sincroniza vencidos del usuario, ejecuta barrido de reservas y
revalida dentro de su transacción. Por eso no se puede deducir el conteo SQL del
número de llamadas del caso de uso. Un rechazo de estudiante con operación
abierta, si se mide, va en un escenario separado; no mezclar sus datos con 201.

## Puerta para medición real (pendiente)

Entrega QA acotada: [runner fail-closed](reservation-runner.mjs) y
[protocolo de operación](PROTOCOL.md). Ejecutar únicamente las pruebas offline
con `node --test scripts/benchmarks/*.test.mjs` desde `backend`. El runner
expone una API de medición HTTP, **no** un comando que abra una conexión real:
sin atestación verificable de rama/BD, validación de fixtures, límite durable de
efectos y limpieza autorizada por IDs no existe integración de producto segura.
No se conectó a Neon ni se ejecutó la matriz. Los pasos siguientes son
requisitos de desbloqueo, no instrucciones para probar contra datos compartidos.

1. **El orquestador debe acreditar una rama/BD Neon desechable y dedicada sin
   filas de terceros**, con esquema ya compatible, endpoint autorizado solo
   para esa BD e inyección de las variables existentes en el proceso de prueba
   por su mecanismo seguro. También debe entregar un manifiesto explícito de
   fixtures sintéticos autorizados (usuarios/cuentas, términos aceptados,
   categoría/recurso/ejemplares, horario y efectos dependientes permitidos), y
   autorizar la limpieza por IDs. No solicitar cadenas, tokens o archivos de
   entorno; no usar un clon que conserve filas de terceros. Abortar si no se
   puede comprobar aislamiento, si el inventario de fixtures no cuadra o si
   hay otras sesiones/servicios haciendo trabajo en la BD del benchmark.
2. Montar un arnés de prueba en loopback siguiendo el [montaje HTTP con dobles](../../test/loans-contracts.spec.ts)
   para el cableado Nest, pero con guard/cuenta, controlador, caso de uso,
   repositorios, adaptadores y persistencia reales para los endpoints medidos.
   Reutilizar la [configuración HTTP de producción](../../src/server-lifecycle.ts:40) sin
   importar el arranque ni registrar [jobs de vencimiento](../../src/modules/loans/loans.module.ts:54).
   Mantener las sincronizaciones y barridos del propio endpoint, no simularlos
   para mejorar el número. Anular la carga de entorno de módulos al montar el
   arnés. Nunca arrancar la app basal contra una BD real compartida.
3. Inyectar un proveedor de prueba en lugar de construir el [PrismaService](../../src/shared/infrastructure/prisma/prisma.service.ts:9)
   automáticamente. Usar el mismo contrato/runtime y un pool exclusivo en el
   mismo proceso; pasar al runtime un binding `pgPool` en lugar de `url`. Crear
   una subclase local de `pg.Client` para ese pool, envolver solo su consulta
   con [`wrapPgQuery()`](reservation-meter.mjs:26) y usar esa clase como
   opción `Client` del pool. No parchear el prototipo global ni el pool;
   configurar la conexión solo con la variable ya inyectada y respetar las
   demás opciones del runtime. Medir la petición de loopback con
   [`measureHttp()`](reservation-meter.mjs:33). Cerrar el arnés y el pool al final;
   no dejar otros usuarios del pool mientras exista una ventana activa. No
   habilitar logs SQL/driver ni propagar excepciones con datos sensibles.
4. Ejecutar ambos árboles de código con el mismo arnés y versiones fijadas.
   Registrar por versión y escenario: N, estado, distribución de conteos por
   clase, mediana y p95 HTTP (rango más próximo, sin mezclar frío/caliente).
   Propuesta: cinco calentamientos y 30 muestras secuenciales por tipo y
   versión, mismo tamaño de datos, configuración, región, ruta de red y pool.
   Si interesa medir arranque/conexión fría, etiquetar una serie adicional y
   separada; no extrapolar el loopback a latencia de frontend desplegado.
5. Prevalidar estado y ámbito antes de cada muestra, utilizar fixtures
   equivalentes y restituir **solo** los efectos de la muestra por IDs verificados,
   fuera de la ventana. Verificar respuesta/efectos y que ninguna escritura
   alcance filas ajenas al manifiesto; registrar un fallo sin datos si no se
   cumple. No usar migración, reset, seeds masivos ni rollback envolvente que
   altere las transacciones observadas. Si no es posible identificar y revertir
   todas las escrituras autorizadas, detener la medición real.
