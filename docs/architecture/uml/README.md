# Modelos del sistema · v0.2.7

**Vista principal:** [UML global interconectado](../../../frontend/public/generated/project/diagrams/modelo-dominio-global.svg) · [fuente PlantUML](modelo-dominio-global.puml).
Cada clase aparece una vez; el trazo azul petróleo identifica los vínculos de Usuario y Ejemplar con Reserva y Préstamo.
El modelo de ocho láminas que sigue se conserva para leer el detalle por contexto.
Con `PLANTUML_JAR` configurado, `node scripts/generate-project-showcase.mjs --domain-global-only` actualiza exclusivamente esta vista y su entrada en Arquitectura.

**[Modelo de dominio](../../../frontend/public/generated/project/diagrams/modelo-dominio.svg)** · **[Modelo físico](../../../frontend/public/generated/project/diagrams/modelo-base-datos.svg)** · [Láminas por contexto](../../../frontend/public/generated/project/diagrams/contextos/)

## Cómo leer los modelos

El [UML de dominio](modelo-dominio.puml) reúne ocho láminas del mismo modelo. Cada raíz representa la entrada a un agregado; el módulo indica su contexto. Los nombres repetidos son referencias a la misma clase, no entidades adicionales. La confianza es un valor del usuario y su nivel se deriva: no existe una tabla de perfiles ni un módulo backend independiente `trust`. Las sanciones y apelaciones se gestionan en `rules`. Los accesorios pertenecen a la plantilla del recurso; reserva, préstamo e inspección conservan su configuración histórica **por valor**.

La lámina **D1** contiene las dos rutas de Usuario a Ejemplar: vía Reserva y vía Préstamo. En ambos casos cada operación tiene un titular y una unidad; cada extremo puede acumular `0..*` operaciones históricas. Una reserva origina como máximo un préstamo. La recogida crea un préstamo activo con la misma unidad y titular. No hay FK Usuario–Ejemplar. Según las [reglas de circulación](../../requirements/business-rules.md), una reserva confirmada o un préstamo activo ocupa el único cupo de un estudiante; el personal puede operar sobre varias unidades distintas.

El [ER físico](modelo-base-datos.puml) muestra las tablas de `public`. Cada ficha de color define sus columnas y dibuja sus FK salientes en notación de pata de cuervo. Los recuadros de referencia muestran **tabla destino** y **columna de origen → columna referenciada**. Incluye las unicidades simples, compuestas y parciales. No representa como tablas ni los objetos guardados en JSONB ni las listas inversas del ORM. Las enumeraciones se almacenan como `text`, conforme al contrato nativo.

**Por qué difieren algunos extremos:** `prestamos.reservaId` es opcional y único en PostgreSQL; no habilita la entrega directa en el flujo actual. Al crear una regla, la transacción inserta la primera versión y la marca como vigente; el esquema por sí solo admite el puntero nulo y no impone un mínimo de versiones hijas. La publicación de términos refiere versiones de regla por manifiesto o compatibilidad histórica, no por una FK.

## Fuentes y reproducción

- [Contrato Prisma 8](../../../backend/prisma/contract.prisma) y [metadatos nativos generados](../../../backend/prisma/contract.json). Este proyecto no utiliza `schema.prisma`.
- [Reserva y recogida](../../../backend/src/modules/loans/infrastructure/persistence/prisma/prisma-reservation.repository.ts), [entidades de préstamos](../../../backend/src/modules/loans/domain/entities/), [cálculo de confianza](../../../backend/src/modules/users/domain/entities/user.ts) y [persistencia de reglas, sanciones y términos](../../../backend/src/modules/rules/infrastructure/persistence/prisma/).
- [Generador focalizado](../../../scripts/project-models.mjs). Editar el UML de dominio; el fuente físico se regenera desde el contrato. Cada bloque `@startuml` es editable y renderizable con el [estilo compartido](estilo-modelos.iuml). El generador compone las láminas sin rasterizar el SVG.

Desde la raíz del repositorio, con las dependencias existentes del backend y Java:

```powershell
$env:PLANTUML_JAR = 'C:\herramientas\plantuml.jar'
node scripts/generate-project-showcase.mjs --models-only
```

Esta orden solo genera modelos: no compila la aplicación, no consulta la base ni regenera las demás secciones del Showcase.

## Arquitectura modular por capas

> **Referencia histórica:** la siguiente sección documenta la matriz original de arquitectura, no el estado de implementación de v0.2.7. Para el dominio y sus cardinalidades vigentes, usar los modelos anteriores.

[`arquitectura-modular.puml`](arquitectura-modular.puml) es la vista objetivo de la arquitectura del backend, no un inventario literal de archivos implementados. Las **columnas representan módulos** y las **filas representan capas**: Presentación, Aplicación, Dominio e Infraestructura. Permite repartir el trabajo por módulo y reconocer sus responsabilidades en cada capa. El frontend Vue.js y PostgreSQL quedan fuera de la matriz del backend NestJS; todos utilizan las tecnologías seleccionadas para el proyecto.

La matriz utiliza una [tabla Creole](https://plantuml.com/creole) dentro del backend para mantener las columnas y filas alineadas sin depender de la distribución automática de paquetes. Prioriza la estructura sobre las flechas. Las dependencias e interacciones detalladas entre contextos se documentan en [Structurizr](../structurizr/README.md). El orden visual de las filas no representa una cadena de dependencias: Presentación invoca casos de uso de Aplicación; Aplicación coordina el dominio y los puertos internos; Infraestructura implementa esos contratos. **El dominio no depende de Infraestructura ni de PostgreSQL.**

Confianza aparece como módulo separado, de acuerdo con el [modelo de confianza vigente](../../requirements/trust-model.md) y el UML: concentra el perfil, las sanciones y las apelaciones, sin duplicar la identidad institucional de Usuarios. Apelaciones no constituye otro bounded context. Reglas y Términos se organiza como módulo de planificación, pero su límite DDD continúa por validar.

Shared/Common no se añade como columna ni como bounded context de negocio. Si se necesita durante la implementación, se limitará a tipos base, errores comunes, utilidades sin significado de negocio y configuración técnica compartida. Identificadores y objetos de valor específicos, como `UsuarioId`, `PrestamoId` o `PorcentajeConfianza`, permanecen en sus módulos propietarios.

Los nombres de controllers, DTO y repositorios orientan el reparto de trabajo, no fijan todavía contratos de API ni clases definitivas. JWT y hash son opciones técnicas de Autenticación pendientes de selección; no se asume aún un proveedor ni un mecanismo de credenciales. Tampoco se fijan umbrales de confianza, restricciones aún pendientes ni la restitución de confianza tras una apelación aceptada.

### Estado de implementación respecto de la vista

El backend ya tiene una estructura ejecutable con los módulos `auth`, `users`, `inventory`, `loans` y `rules`, infraestructura Prisma compartida y casos de uso tipados. `inventory` contiene comportamiento y pruebas; los demás módulos son principalmente esqueletos con implementación pendiente.

La estructura integrada desde `develop` fue creada antes de separar conceptualmente `trust`: mantiene contratos provisionales de confianza y sanciones dentro de `users`, y apelaciones dentro de `rules`. El UML, los requisitos y esta matriz son la fuente del diseño objetivo; mover esas responsabilidades al módulo `trust` debe realizarse como una tarea posterior y coordinada, no como parte de esta corrección documental.

La matriz recoge los préstamos planificados y sus intervalos definidos en el UML. Existe un ajuste de trazabilidad pendiente en [requisitos funcionales](../../requirements/functional.md): RF-17 solo menciona préstamos activos y RF-19 no distingue el alta de un préstamo futuro de su inicio. Esta vista no decide cuándo un ejemplar planificado cambia a `PRESTADO`.

Para validar y renderizar esta vista desde la raíz del repositorio, con Java y la variable `PLANTUML_JAR` apuntando al JAR local:

```powershell
$salida = Join-Path ([System.IO.Path]::GetFullPath($env:TEMP)) 'prestamos-arquitectura'
New-Item -ItemType Directory -Force -Path $salida | Out-Null
java -jar $env:PLANTUML_JAR -charset UTF-8 -checkonly docs/architecture/uml/arquitectura-modular.puml
java -jar $env:PLANTUML_JAR -charset UTF-8 -tsvg -o $salida docs/architecture/uml/arquitectura-modular.puml
java -jar $env:PLANTUML_JAR -charset UTF-8 -tpng -o $salida docs/architecture/uml/arquitectura-modular.puml
```

La ruta de salida es absoluta y temporal; los renderizados no se incorporan al repositorio.
