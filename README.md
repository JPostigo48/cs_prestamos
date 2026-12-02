# CS Préstamos · v0.2.7

CS Préstamos gestiona la circulación de libros, equipos electrónicos y material deportivo de la Escuela Profesional de Ciencia de la Computación (EPCC) de la UNSA. Centraliza la disponibilidad de **ejemplares físicos**, evita asignaciones simultáneas de una misma unidad y conserva quién la reservó, cuándo se entregó y cómo se cerró la operación.

El sistema integra registro y revisión de cuentas, inventario, reservas, préstamos, devoluciones e inspección de accesorios. Los roles son **Usuario**, **Operador** y **Administrador**. La confianza determina parte de la elegibilidad: se inicia en 75 %, puede mejorar por devoluciones puntuales sin incidencias y puede reducirse por faltas. Las sanciones, suspensiones y apelaciones conservan el historial y la política aplicada.

## Requisitos previos

- **Node.js 24.x y npm 11.x**, combinación recomendada para la entrega. Prisma requiere Node.js **22.18.0 o superior**; el flujo del proyecto usa Node.js 24. Comprueba tu instalación con `node -v` y `npm -v`.
- **Navegador web** y conexión de red para instalar dependencias y acceder a los servicios remotos configurados.
- **PostgreSQL accesible y con esquema compatible**. Usa PostgreSQL **16 o superior** para contar con todas las funciones, incluida la cronología de recursos. Docker con Compose solo es necesario si eliges ejecutar PostgreSQL con el servicio local incluido; no hace falta para Neon.
- **Supabase Storage** configurado para las evidencias. Si recibiste el entorno de evaluación preparado, reutiliza esa configuración.

## A. Guía rápida: ejecutar desde el ZIP de entrega

Si `backend/.env` ya está configurado y la base de evaluación ya fue inicializada, **no ejecutes migraciones, inicializaciones ni resets**. El arranque normal no requiere volver a cargar los datos de demostración.

1. Descomprime el ZIP y abre una terminal en la raíz, donde están este README y el `package.json` principal.
2. Instala las dependencias de ambos paquetes con sus archivos de bloqueo:

   ```bash
   npm ci --prefix backend
   npm ci --prefix frontend
   ```

3. Desde la raíz, inicia el backend y deja su terminal abierta:

   ```bash
   npm run back
   ```

4. En otra terminal, también desde la raíz, inicia el frontend:

   ```bash
   npm run front
   ```

5. Abre [el inicio de sesión](http://localhost:5173/login) y utiliza la cuenta de demostración proporcionada por el equipo. Para consultar el proyecto sin iniciar sesión, abre [Project Showcase](http://localhost:5173/project).

| Servicio | Dirección local predeterminada |
| --- | --- |
| Frontend (Vite) | [http://localhost:5173](http://localhost:5173). Si el puerto está ocupado, usa la URL que muestra Vite. |
| Backend (NestJS) | [http://localhost:3000](http://localhost:3000). Vite reenvía `/api` a ese puerto; para comprobar PostgreSQL desde el backend, consulta [`/health/database`](http://localhost:3000/health/database). |

Si la API no responde, revisa la terminal del backend y confirma que el destino configurado es accesible y que el servidor escucha en el puerto esperado. **No intentes corregir un fallo de arranque con `db:init` o `db:reset`.** Si falta configuración en el ZIP, usa el escenario B.

## B. Configuración desde cero

### 1. Configura el entorno

No hay archivos `.env.example` versionados. Si el ZIP trae archivos de configuración, consérvalos; si no, usa la siguiente referencia. Los valores son **ficticios** y se deben sustituir únicamente en el archivo local.

**`backend/.env`** (obligatorio para arrancar si las variables no están ya provistas al proceso):

```dotenv
DATABASE_URL=postgresql://usuario_demo:REEMPLAZAR@127.0.0.1:5432/cs_prestamos
JWT_SECRET=REEMPLAZAR_POR_UN_SECRETO_ALEATORIO_LARGO
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=REEMPLAZAR_POR_LA_CLAVE_PRIVADA_DEL_PROYECTO
```

- **PostgreSQL:** crea una base y un usuario autorizados, y adapta la URI al destino. Si usas **Neon**, usa la cadena de conexión de la base asignada, con TLS. Para `db:init` y `db:reset`, la CLI solo admite un destino local de loopback o el **endpoint directo de Neon** (sin `-pooler`); revisa las guardas en la [guía de operaciones](docs/operations/database.md). Con Neon no ejecutes `npm run db`. Para usar el contenedor local del repositorio con Docker Compose, ejecuta `npm run db` y configura la conexión correspondiente al puerto **5432**. Este comando inicia PostgreSQL; no crea el esquema de la aplicación ni carga datos.
- **Autenticación:** configura un `JWT_SECRET` propio. `JWT_EXPIRES_IN` es opcional (valor predeterminado del emisor: `3600s`). El acceso de la entrega utiliza credenciales propias; no requiere configurar Google.
- **Evidencias:** configura `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en el **backend** y crea el bucket privado `loan-evidence`. Para separar los adjuntos de registro, crea otro bucket privado y configura `REGISTRATION_EVIDENCE_BUCKET` con su nombre; si no se define, se usa `loan-evidence`. La aplicación guarda referencias y metadatos en PostgreSQL y controla el acceso a los archivos. Nunca pongas la clave privada en un archivo del frontend.
- **Puerto:** `PORT` es opcional y vale `3000` por defecto. Para el arranque local mantén ese puerto, que es el destino del proxy de Vite.

**`frontend/.env`** es opcional. Si no existe, la aplicación usa `/api` y el proxy local. Solo cuando el entorno lo requiera, define `VITE_API_BASE_URL` con la ruta o URL pública de una API accesible desde el navegador. Las variables `VITE_*` no son privadas.

No publiques archivos `.env` ni CSV privados. Para una entrega académica usa datos y servicios de demostración aislados; facilita los accesos únicamente por el canal acordado con la docente.

### 2. Instala dependencias y prepara el esquema si es nuevo

Desde la raíz, ejecuta los dos comandos `npm ci` del escenario A. Prisma se usa en modo *contract-first*: el contrato está en [`backend/prisma/contract.prisma`](backend/prisma/contract.prisma) y los artefactos `contract.json` y `contract.d.ts` ya se incluyen en el repositorio. **No hay que regenerarlos en un ZIP completo.** Solo si faltan o si se cambió el contrato, el comando vigente es:

```bash
npm --prefix backend run prisma:generate
```

Para una **base nueva y autorizada**, revisa el estado del esquema con `npm run prisma:status`. Tras revisar las migraciones pendientes y confirmar el destino, `npm run prisma` aplica las migraciones. Separa este paso de la carga de datos iniciales: `db:init` no crea ni repara tablas. Si el esquema es compatible y la base ya tiene datos de evaluación, vuelve al escenario A.

### 3. Inicializa los datos solo si todas las tablas están vacías

| Acción | Qué hace |
| --- | --- |
| **Arranque normal** · `npm run back` y `npm run front` | Usa la base ya preparada. No instala el esquema ni vuelve a sembrar datos. |
| **Inicialización** · `db:init` | Carga datos de demostración únicamente si las 25 tablas de negocio están vacías y el esquema es compatible. Requiere los CSV privados autorizados de `backend/seed-private/`, además de los insumos versionados. |
| **Reconstrucción** · `db:reset` y luego `db:init` | Procedimiento excepcional de mantenimiento. El reset elimina los datos de las tablas de negocio y no crea respaldo. **No lo ejecutes sobre el entorno preparado para la evaluación.** |

La carga inicial incluye **55 usuarios** con cuentas y aceptaciones de demostración, las categorías institucionales, **23 recursos, 45 ejemplares, 46 accesorios y 35 políticas**, la publicación inicial de términos y la configuración del horario y la espera de recogida.

**Validación y aplicación de init.** La CLI de mantenimiento no carga `backend/.env` automáticamente. Si la consola no tiene el entorno provisto, utiliza el método de la [guía de operaciones](docs/operations/database.md#secuencia-futura-en-powershell-desde-la-raíz-no-ejecutar-sin-autorización-de-escritura) para pasarlo al proceso sin mostrar credenciales. Ejecuta desde la raíz, con el backend y demás escritores detenidos:

```bash
npm run db:init -- --validate-inputs
npm run db:init -- --dry-run
```

El primer comando valida insumos sin conectarse; el segundo consulta el destino autorizado y muestra la **huella SHA-256**. Solo si el esquema es compatible, todos los conteos son cero y tienes autorización para escribir, indica esa misma huella en los flags requeridos:

```powershell
$huella = Read-Host 'Huella SHA-256 mostrada por db:init --dry-run'
# Para una base local autorizada:
npm run db:init -- --apply "--target=$huella" "--writers-stopped=$huella"
# Para Neon autorizado, usa este comando en lugar del anterior:
# npm run db:init -- --apply "--target=$huella" "--writers-stopped=$huella" "--confirm-remote=$huella"
```

El reset opcional usa otros argumentos: `npm run db:reset -- --dry-run` para inspeccionar y `npm run db:reset -- --confirm-target=DESTINO_EXACTO` para aplicar. Sustituye `DESTINO_EXACTO` por el identificador `host:puerto/base/public` mostrado por la CLI; no uses la URI de conexión ni los flags de init. Consulta los requisitos de autorización, respaldo y ventana sin escritores en [Operaciones de base de datos](docs/operations/database.md) antes de considerar una reconstrucción.

## Guía breve de uso

Ingresa en [`/login`](http://localhost:5173/login) con tu cuenta de demostración. El panel [`/app`](http://localhost:5173/app) muestra las acciones habilitadas para tu rol. Si no tienes una cuenta asignada, [`/register`](http://localhost:5173/register) permite solicitar una; la solicitud no da acceso hasta la aprobación.

- **Usuario:** consulta el catálogo y la disponibilidad, reserva una unidad concreta, revisa sus reservas y préstamos, y consulta su confianza, sanciones y opciones de apelación. Un estudiante tiene un solo cupo entre reserva confirmada y préstamo activo.
- **Operador:** verifica la recogida, registra entregas y préstamos, inspecciona componentes y registra devoluciones, incidencias y evidencias según sus permisos.
- **Administrador:** gestiona usuarios, inventario, reglas y publicaciones, sanciones, apelaciones, horario y ventana de recogida.

En [`/project`](http://localhost:5173/project), el **Project Showcase** permite explorar la arquitectura, los modelos, la API, la base de datos y las políticas. En **Equipo** se consultan interactivamente las entregas agrupadas por fase y sprint y la participación por integrante; la [planificación completa](docs/planning/README.md) está en la documentación. No es necesario generar los diagramas para ver los que se incluyen en la entrega.

## Arquitectura y tecnologías

La aplicación web usa **Vue 3, TypeScript, Vite, Tailwind CSS y Lucide**. Consume una API REST de **NestJS** que autoriza por rol y titularidad con **JWT** y almacena contraseñas con **Argon2id**. Los datos de negocio se conservan en **PostgreSQL** mediante **Prisma**; los archivos de evidencia se almacenan en **Supabase Storage**.

El backend es un **monolito modular** organizado con DDD y capas de presentación, aplicación, dominio e infraestructura. Separa autenticación, usuarios, inventario, circulación, reglas y términos, y configuración del sistema. Al arrancar, el planificador reconstruye los vencimientos a partir de PostgreSQL y los programa en memoria mediante un único temporizador.

## Para asistentes de programación

1. Lee este README y la documentación operativa pertinente. Inspecciona los scripts de los `package.json` de la raíz, backend y frontend antes de ejecutar comandos.
2. Comprueba si existen `backend/.env` y `frontend/.env` **sin imprimir su contenido**. Reutiliza la configuración existente sin sobrescribirla. No muestres, registres ni publiques credenciales o datos de demostración.
3. Si faltan dependencias, instala con los comandos de la guía rápida. Levanta el sistema con `npm run back` y `npm run front` en terminales separadas desde la raíz.
4. Si el backend ya está activo contra esa base, reutilízalo. **No inicies múltiples instancias contra la misma base:** el planificador es local al proceso y no coordina vencimientos entre instancias.
5. No reinicialices la base ni ejecutes resets o migraciones destructivas para levantar el proyecto. Si faltan datos o configuración, informa del bloqueo sin modificar los datos de demostración sin autorización.

## Documentación adicional

- [Arquitectura y modelos UML/físico](docs/architecture/uml/README.md) · [Integración frontend–backend](docs/architecture/frontend-integration.md)
- [Requisitos](docs/requirements/README.md) · [Reglas de negocio](docs/requirements/business-rules.md) · [Términos y condiciones](docs/requirements/terms-and-conditions.md)
- [Operaciones de base de datos](docs/operations/database.md) · [Planificación](docs/planning/README.md) · [Aportes del equipo](docs/planning/academic-progress.md)
- [Índice de documentación](docs/README.md) · [CHANGELOG](CHANGELOG.md)
