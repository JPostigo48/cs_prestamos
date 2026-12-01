# Protocolo QA v0.2.5 — reserva HTTP (no ejecutado en PostgreSQL)

## Estado y pasos exactos

1. Desde `cs_prestamos/backend`, ejecutar `node --test scripts/benchmarks/*.test.mjs`.
   Prueba medidor y runner con HTTP/driver simulado, sin BD, sin lectura de `.env`.
2. Preparar **dos builds explícitos y separados**, referencia
   `575096030a19ff12411059bacf7c6dae7732a207` y commit candidato fijado;
   anotar Node, lockfile, árbol exacto, flags, región y tamaño del pool. No
   iniciar el backend normal. Nunca mezclar resultados de los dos builds.
3. Antes de habilitar acceso, el operador debe acreditar por un canal externo
   independiente que el destino es una rama **y BD** Neon dedicadas, desechables,
   sin filas de terceros, sin otros servicios/sesiones y con esquema compatible.
   Conservar prueba privada de branch ID, database ID, host allowlisted, huella
   SHA-256 de la URL completa inyectada, `allowedHost` y `databaseName` exactos,
   `sslmode=require` o `verify-full` (sin publicar URL/huella en reportes) y
   autorización de uso y disposición. La huella comparada por el runner **no
   demuestra** aislamiento ni legitimidad del host por sí sola.
4. Preaprovisionar, sin que este benchmark haga seed, migración ni reset, un
   manifiesto privado de IDs sintéticos explícitos: `caseId`, perfil
   `ESTUDIANTE`/`DOCENTE`, `holderId`, `accountId`, `acceptedTermsId`,
   `resourceId`, `copyId`, `requestedAt` futuro válido y `expectedStatus: 201`.
   Exigir IDs de cuenta/identidad vinculados al JWT y términos actuales, cuenta
   habilitada, política y horario vigentes, copia disponible, sin reserva/préstamo
   abierto ni bloqueos para los casos 201. No guardar JWT en el manifiesto.
5. Inyectar `DATABASE_URL`, `JWT_SECRET`, `BENCHMARK_JWT_ESTUDIANTE` y
   `BENCHMARK_JWT_DOCENTE` desde un mecanismo autorizado que no lea archivos
   `.env`; evitar variables de conexión alternativas y carga automática de
   dotenv. Un adaptador **aún no implementado** debe validar en modo lectura
   contra la BD ya atestada identidad, estados, exclusividad de sesiones y
   manifest antes de arrancar Nest; devolver `true` a las puertas del runner
   solo tras estas comprobaciones. No enviar secretos a stdout, excepciones o
   comandos compartidos.
6. Pendiente: implementar adaptador local con pool exclusivo `pg.Client` cuya
   consulta física sea envuelta por `wrapPgQuery`; conectar el mismo contrato
   Prisma mediante binding `pgPool`, sustituir el proveedor de prueba antes de
   `app.init()`, deshabilitar carga automática de entorno, aplicar parser/filtro/
   pipes de producto, montar en `127.0.0.1` puerto efímero **sin arrancar jobs**.
   El import actual de `dotenv/config` en el servicio y el bootstrap que inicia
   vencimientos impiden reutilizar el arranque de producto sin esta adaptación.
   El runner rechaza hooks faltantes antes de cualquier I/O. No usar `main`.
7. Para cada muestra: verificar idle, elegibilidad y copia; delimitar durablemente
   los IDs originados por la corrida; hacer un POST sin redirect/retry, consumir
   el cuerpo y verificar 201 y efectos **por IDs** fuera de la ventana. Disponer
   únicamente efectos pertenecientes al run ID después de autorización. Si no
   existe delimitación durable de **todas** las escrituras (incluidos barridos,
   deadlines, triggers), no medir: documentar disposición manual de la rama
   aislada al finalizar, no inventar `DELETE`/rollback envolvente. Fallo o
   respuesta incierta: parar, no reintentar, aislar rama y revisar IDs antes de
   cualquier intervención. El runner no ejecuta SQL de limpieza.
8. Solo después de verificar equivalencia: cinco calentamientos y 30 muestras
   secuenciales por perfil/build; separar `cold` (primer arranque/conexión) de
   `warm`, login y precarga de los tiempos del POST. Informar estado, N,
   distribución de cada comando, mediana y p95 nearest-rank de HTTP; no sumar
   tiempos paralelos. La ventana de `measureHttp` incluye espera de pool y
   consumo del cuerpo, excluye verificación/limpieza. `begin`/`commit` del driver
   incluyen cursores y no equivalen a transacciones de negocio; no equivalen a
   round trips ni a sentencias de SQL embebidas. Repetir UI/GET en serie aparte.

## Matriz de nueve carreras (plan, ninguna ejecutada)

Cada carrera exige dos conexiones independientes, barrera sincronizada antes del
POST, timestamps del servidor, identidad de cada request, observación de espera
vs idle con `pg_stat_activity` restringida a la BD dedicada, y assertions SQL
parametrizadas **por IDs del manifiesto y de la corrida**, fuera de la ventana.
Registrar los estados de ambas respuestas; no asumir 201 en estas carreras.

| # | Contendientes / estado inicial | Assertion PostgreSQL por IDs tras ambas |
|---|---|---|
| 1 | mismo titular, misma copia | como máximo una reserva activa de esa copia/titular |
| 2 | titulares distintos, misma copia | a lo sumo una reserva activa de esa copia |
| 3 | mismo titular, copias distintas | no duplicar operación abierta del titular |
| 4 | estudiante vs docente, última copia | stock no negativo, una reserva ganadora |
| 5 | POST vs cancelación autorizada, misma copia | estados finales coherentes, sin duplicados activos |
| 6 | POST vs recogida, misma copia | préstamo/reserva referencian IDs consistentes |
| 7 | POST vs expiración de reserva, misma copia | ninguna copia simultáneamente ocupada por dos operaciones |
| 8 | POST vs cambio de elegibilidad/términos del titular | reserva confirmada solo si política final lo permite |
| 9 | POST vs cambio de disponibilidad/recurso | resultado y stock concuerdan con estado final |

Para cada una: verificar restricciones/índices y plan de consultas críticas
mediante `EXPLAIN (ANALYZE, BUFFERS)` **solo** en rama descartable autorizada,
fuera de medición; `ANALYZE` ejecuta la consulta y puede escribir. Si solo se
autoriza lectura, usar `EXPLAIN` sin `ANALYZE` sobre SELECT parametrizado. Registrar
esperas de locks, deadlocks/timeouts, número de transacciones reales por IDs y
sesiones idle antes/después (no atribuir a PostgreSQL un `BEGIN` del cursor).
No se han ejecutado estas carreras ni EXPLAIN. El ejecutor serial no las simula.
