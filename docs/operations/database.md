# Base de datos: mantenimiento de pruebas (CLI v0.2.7)

Este procedimiento es una especificación de **checkout con documentación, dependencias y archivos privados locales**; no se admite un bundle autónomo. No iniciar servidor ni trabajos. Ejecutar desde la **raíz del repositorio**; los alias npm delegan al backend (Node/tsx y contrato generado existente) con todos los flags tras `--`. `DATABASE_URL` debe estar provista de forma segura al proceso; **no** incluirla en argumentos ni terminal compartido. Ningún comando carga `.env` implícitamente. La validación offline no necesita `DATABASE_URL`.

Esta es la única guía operativa vigente de init/reset. Los flags exactos se rigen por [init](../../backend/prisma/scripts/init.ts), [reset](../../backend/prisma/scripts/reset.ts) y sus [guardas](../../backend/prisma/scripts/common.ts). El documento editorial v0.2.7 no es el número de publicación en BD. Los ejemplos describen el procedimiento, no conceden autorización de conexión ni de escritura.

## Comprobación sin DB

Desde la raíz, `npm run db:init -- --validate-inputs` analiza ambos CSV privados UTF-8 (incluido BOM y CSV entrecomillado), el Markdown editorial y los datos declarativos; informa solo conteos. Nunca instancia cliente ni hashea passwords. `npm --prefix backend run typecheck` incluye CLI y seeds. Los CSV son insumos locales y permanecen ignorados.

Custodiar CSV fuera del repositorio; no registrar filas, identidades, hashes de contraseñas, URLs ni secretos en commits, logs, tickets o capturas. La validación offline requiere los insumos privados locales y no se debe simular una publicación real a partir del borrador.

## Preflight de DB (solo cuando se autorice un destino seguro)

Desde la raíz y con destino autorizado: `npm run db:init -- --dry-run` y `npm run db:reset -- --dry-run` solo leen esquema/identidad, FKs y conteos de **25 tablas de negocio**. No proporcionan identidades ni URLs. Init devuelve la huella SHA-256 de la cadena exacta `DATABASE_URL`; reset presenta `host:puerto/base/public` (sin usuario, contraseña ni parámetros). El dry-run de reset ejecuta el preflight y los conteos dentro de una transacción PostgreSQL `READ ONLY`; no ejecuta `LOCK` explícito, DML ni preparación Argon2. Esta consulta remota requiere autorización específica; no acredita que el reset real sea aplicable.

Destinos aceptados: loopback (`localhost`, `127.0.0.1`, `::1`) o endpoint Neon AWS **directo** `ep-*.REGION.aws.neon.tech` o `ep-*.c-N.REGION.aws.neon.tech` (`N` numérico), nunca `-pooler` ni host genérico. Para Neon se admite omitir `sslmode` o indicar `require` o `verify-full`: la conexión de mantenimiento siempre usa `verify-full` en memoria, sin cambiar `DATABASE_URL` ni su huella. Se rechazan modos débiles, parámetros duplicados o incompatibles y la desactivación de la verificación TLS de Node. Un rechazo de destino ocurre antes de consultar el esquema. Conexión verificada por usuario y base, por puerto cuando es explícito y por dirección loopback en local. Init conserva `--apply`, `--target=<HUELLA_SHA256>` y `--writers-stopped=<MISMA_HUELLA>`; para Neon, además `--confirm-remote=<MISMA_HUELLA>`. Reset usa **solo** `--confirm-target=<host:puerto/base/public>`, con valor exacto mostrado por la CLI cuando falta; no admite `--apply` ni los flags de init. La ausencia de sesiones en `pg_stat_activity` se comprueba en ambos flujos, pero no demuestra ausencia de reconexiones futuras. No usarlo si no puede mantenerse la condición hasta completar la transacción.

Orden operativo: detener y drenar backend HTTP, scheduler (reservas, mora y restricciones) y otros escritores; inspeccionar y validar, reset autorizado, init autorizado con todas las tablas vacías, verificar y solo entonces reactivar los servicios. La confirmación del destino **no** acredita el estado de escritores. Documentar responsable/hora/estado fuera de la CLI; una sesión ausente puede reconectarse.

## Reset (escritura solo con autorización futura)

Desde la raíz, inspección autorizada: `npm run db:reset -- --dry-run`. Si se invoca `npm run db:reset` sin confirmación, muestra el destino esperado y la instrucción, sin conectarse ni ejecutar DML. Aplicación **solo bajo autorización futura independiente**: `npm run db:reset -- --confirm-target=<host:puerto/base/public>`; sustituir el marcador por el valor exacto que muestra la CLI para el destino configurado, incluido puerto explícito o 5432 por defecto.

Antes de cualquier reconstrucción, ejecutar `npm run db:init -- --validate-inputs` como paso operativo recomendado; no es prerrequisito de la CLI de reset, que no lee ni valida CSV o términos. **Reset elimina datos de forma irreversible: esta CLI no crea respaldo ni permite recuperarlos.** Si la política operativa exige recuperación, obtenerla y verificarla por un procedimiento independiente antes de autorizar el reset. No pasar URI, usuario, contraseña ni parámetros de conexión en flags.

En **una misma transacción**, toma el bloqueo consultivo compartido con init y `ACCESS EXCLUSIVE` de las 25 tablas `ONLY` antes del preflight físico/capabilities/FKs y los conteos. Un único `TRUNCATE TABLE ONLY public."…", … RESTART IDENTITY RESTRICT` vacía exclusivamente las tablas de aplicación, sin CASCADE, DDL, ledger ni cambios de esquema; verifica conteos cero antes de commit. El contrato actual no declara secuencias propias: `RESTART IDENTITY` no tiene efecto; secuencias propias agregadas fuera del contrato bloquean reset antes del truncado. Bloqueos y sentencias tienen timeout; una falla revierte la transacción. Mantener la ventana sin escritores hasta completar la operación.

## Init (escritura solo con autorización futura)

`npm run db:init -- --apply --target=<HUELLA_SHA256> --writers-stopped=<MISMA_HUELLA> [--confirm-remote=<MISMA_HUELLA>]`

Prepara/valida todo (incluidos hashes Argon2id con concurrencia cuatro) antes de conectar. Bloquea las mismas 25 tablas en una transacción; aborta si **cualquiera** contiene filas, sin reset ni publicación sobre datos previos. Crea categorías, 35 versiones y punteros, una versión 1 del Markdown oficial con manifiesto de IDs, 23 recursos/45 ejemplares/46 accesorios, 55 usuarios/cuentas/aceptaciones y configuración de 30 min/horario Lima. Una auditoría señala administrador **de prueba**; las aceptaciones son **precarga de prueba, no consentimiento personal acreditado**. Verifica conteos y estado antes del commit. En una falla, la transacción de init revierte sus propios INSERT, no otros cambios previos. Las cuentas reciben UUID nuevos: tokens JWT existentes no deberían resolver cuentas; comprobar revocación efectiva en auth por ID de cuenta, sin cambiar secretos.

No se ha certificado compatibilidad contra PostgreSQL o Neon en esta fase offline. Antes de ejecutar operaciones reales, verificar permisos de pg_catalog, versión física y FKs tras reparaciones parciales, capacidad del usuario para locks, política de mantenimiento de escritores y autenticación/revocación en el destino aprobado.

### Secuencia futura en PowerShell (desde la raíz; **no ejecutar sin autorización de escritura**)

Proveer `DATABASE_URL` al proceso sin mostrarla. Si el entorno está configurado en `backend/.env` y la variable no está ya definida en la consola, Node puede cargar ese archivo y abrir una sesión PowerShell hija que hereda el entorno. Desde la raíz, abrirla con:

```powershell
node --env-file=backend/.env -e "const r = require('node:child_process').spawnSync('powershell.exe', ['-NoLogo', '-NoProfile'], { stdio: 'inherit' }); process.exitCode = r.status ?? 1"
```

En esa sesión (o en la consola si el entorno ya está provisto), detener backend y demás escritores, obtener/verificar respaldo por separado si se requiere recuperación y comprobar compatibilidad del destino. Copiar el destino **sin URL** de la salida de reset y la huella SHA-256 de la salida de init; ingresarlos con `Read-Host` sin guardarlos en historial ni imprimirlos en informes. Ejecutar cada paso por separado y detenerse si `$LASTEXITCODE` no es 0. Si la política local bloquea el script PowerShell de npm, usar `npm.cmd` en lugar de `npm` sin modificar la política:

```powershell
npm run db:init -- --validate-inputs
npm run db:reset -- --dry-run
npm run db:init -- --dry-run
$resetTarget = Read-Host 'Destino exacto mostrado por db:reset (host:puerto/base/public)'
$initFingerprint = Read-Host 'Huella SHA-256 mostrada por db:init --dry-run'
# Solo con autorización independiente y ventana de mantenimiento vigente:
npm run db:reset -- "--confirm-target=$resetTarget"
npm run db:reset -- --dry-run
# Continuar solo con los 25 conteos en cero y autorización de init:
npm run db:init -- --apply "--target=$initFingerprint" "--writers-stopped=$initFingerprint" "--confirm-remote=$initFingerprint"
npm run db:reset -- --dry-run
```

El último flag de init corresponde a Neon; omitir `--confirm-remote` para loopback. Volver a inspeccionar y reactivar servicios únicamente tras verificación independiente; detener la secuencia ante cualquier fallo o bloqueo de esquema.

## Scope exacto

`aceptaciones_terminos`, `accesorios_recurso`, `ajustes_incumplimiento`, `apelaciones`, `auditorias_usuario`, `categorias_recurso`, `cierres_prestamo`, `configuracion_reservas`, `cuentas_acceso`, `devoluciones`, `ejemplares`, `evidencias_prestamo`, `evidencias_vinculacion`, `incumplimientos`, `inspecciones_devolucion`, `observaciones_ejemplar`, `prestamos`, `recursos`, `reglas_uso`, `reservas`, `sanciones`, `solicitudes_registro`, `usuarios`, `versiones_regla`, `versiones_terminos`. Si el contrato cambia, se rechaza el scope hasta una revisión explícita. En particular no se toman decisiones basadas en ledger de migraciones.

La antigua reparación masiva de condiciones está **deshabilitada**; solo diagnóstico de lectura `npm run repair:copy-conditions -- --dry-run` bajo destino autorizado (ver [histórico](../architecture/repair-copy-conditions.md)). La reparación parcial de esquema de versiones de reglas también conserva únicamente la vista SQL offline y no equivale a validación física de un destino: antes de cualquier aplicación futura se requerirá comprobar físicamente esquema y permisos en ese momento. No ejecutar correctivos en esta tarea. Los términos históricos aceptados no se reescriben.

Revisar antes las migraciones parcialmente adelantadas con el [registro histórico](../architecture/rules-schema-repair.md); no inventar aplicación del ledger. Para publicar reglas nuevas sin vaciar la base se requiere un flujo de publicación **independiente y autorizado**, conforme al [contrato de publicaciones](../architecture/public-terms.md), nunca init sobre tablas pobladas. Las directas son idempotentes por **clave de solicitud**, no por identidad universal del hecho. La elegibilidad histórica no comprobable bloquea conservadoramente la operación afectada; no elimina automáticamente registros históricos. Las pruebas offline no certifican compatibilidad PostgreSQL/Neon real, revocación efectiva de JWT ni recuperación de datos; controlar nuevos IDs de cuenta antes de reabrir accesos.
