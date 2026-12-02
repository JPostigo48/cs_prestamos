---
document: planning-index
version: v0.0.1
status: in_progress
owner: Juan Carlos Postigo Cabana
---

# Planificación del proyecto

Esta carpeta es la fuente de verdad de la planificación del sistema de gestión de préstamos universitarios: roadmap, backlog, estrategia de ramas y versiones, y el detalle de cada sprint. No documenta arquitectura ni requisitos; cuando hace falta ese detalle se enlaza [`docs/requirements/`](../requirements/README.md) o [`docs/architecture/`](../architecture/uml/README.md). El cierre académico agrupa las entregas en tres sprints; no se reinterpreta la convención Git histórica como un commit por entrega.

El contenido es Markdown versionado en el repositorio. Está escrito con encabezados predecibles, tablas simples y front matter consistente para servir como fuente del **Project Showcase**, una línea de trabajo frontend paralela a los Sprints 0 a 2. Las vistas existentes se distinguen de las tareas todavía pendientes.

## Organización

| Documento | Contenido |
| --- | --- |
| [Roadmap](roadmap.md) | Progresión de sprints, línea paralela Project Showcase y funcionalidades futuras identificadas. |
| [Backlog](backlog.md) | Elementos de trabajo con identificador estable, módulo, responsable, prioridad, sprint, versión y estado. |
| [Flujo de trabajo con Git](git-workflow.md) | Ramas permanentes y temporales, convención de commits con prefijo de versión, Pull Requests, tags y control de conflictos. |
| [Sprint 0](sprints/sprint-00.md) | Fase 1: T1–T3 y E1; análisis, diseño y base tecnológica. |
| [Sprint 1](sprints/sprint-01.md) | Fase 2: T4–T6 y E2; desarrollo e integración. |
| [Sprint 2](sprints/sprint-02.md) | Fase 3: T7–T8 y E3; consolidación, optimización y culminación. |
| [Avances académicos](academic-progress.md) | Cronología de once entregas y aportes individuales, con fechas de referencia identificadas. |

## Equipo y responsabilidades principales

| Integrante | Responsabilidad principal | Área de trabajo habitual |
| --- | --- | --- |
| Juan Carlos Postigo Cabana | Planificación, arquitectura, documentación, backend base, contratos de API, coordinación entre módulos y Project Showcase. | `docs/planning/`, `docs/architecture/`, `backend/src/`, `frontend/src/modules/project-showcase/` |
| Ronald Reynaldo Valdez Agüero | Base de datos y persistencia: PostgreSQL, esquema, migraciones, datos iniciales e integridad. | Esquema y migraciones, capa de infraestructura |
| Mauricio Alejandro Farfán Huayta | Diseño visual, identidad, layout principal, navegación y componentes compartidos del frontend. | `frontend/src/app/`, `router/`, `layouts/`, `shared/` |
| Luis Antonio Chipana Chura | Frontend funcional por módulos, incluido el responsive de sus propias vistas. | `frontend/src/modules/` |

Cada responsable frontend implementa el comportamiento responsive de lo que desarrolla. El trabajo no se divide en «escritorio» y «responsive»: se divide por módulos. El detalle de esta separación y de la coordinación sobre archivos globales está en [control de conflictos](git-workflow.md#control-de-conflictos).

Los sprints distinguen el plan técnico original de la retrospectiva académica. La vista Equipo usa la [cronología académica](academic-progress.md): ocho tareas y tres exámenes; las atribuciones de las fases 1 y 2 se conservan literalmente y los aportes de Fase 3 proceden de la información del equipo para este cierre.

Project Showcase es una sección de documentación del proyecto, no un módulo del negocio. Juan Carlos se encarga de su visualización frontend sin asumir el frontend funcional de préstamos asignado a Mauricio y Luis. `docs/project-planning` agrupa la planificación y sus ajustes de visualización. Las rutas y entregas por sprint están en el [roadmap](roadmap.md).

## Estado de la planificación

| Sprint | Nombre | Estado | Versión objetivo |
| --- | --- | --- | --- |
| 0 | Fase 1 — análisis, diseño y base tecnológica | Antecedentes documentados; cierre formal no acreditado | `v0.0.1` (objetivo histórico) |
| 1 | Fase 2 — desarrollo e integración | Antecedentes documentados; presentación E2 no confirmada | `v0.1.0` (objetivo histórico) |
| 2 | Fase 3 — consolidación y culminación | Preparación E3; presentación no confirmada | `v0.2.7` (integración local, no publicación) |

Sprint 0 incluye también la base tecnológica de T3, aunque el plan inicial la separaba del análisis. Los prefijos de versiones históricas describen el plan original, no necesariamente las entregas académicas ni versiones publicadas.

## Convenciones de estos documentos

- Cada archivo de sprint comienza con front matter que incluye `sprint`, `name`, `status`, `version` y `commit_prefix`. `version` y `commit_prefix` coinciden siempre.
- `status` toma uno de tres valores: `planned`, `in_progress` o `completed`.
- Los identificadores del backlog (`INV-01`, `LOAN-03`, …) son referencias estables. Se evita renumerar, igual que con `RF-xx`, `RNF-xx` y `RN-xx` en requisitos.
- Los commits esperados que figuran en cada sprint son planificación orientativa, no una lista cerrada ni un commit obligatorio por línea.
- Las secciones «Pull Requests», «Resultado del sprint» y «Versión resultante» se rellenan durante y al cerrar el sprint, no al planificarlo.

## Documentación y visualización

`/project` y sus subrutas muestran planificación, arquitectura, API, modelos, equipo y flujo Git según los datos disponibles. Los Markdown de `docs/planning/` siguen siendo la fuente de verdad de planificación. Los diagramas `.puml` y `workspace.dsl`, el código backend y la especificación OpenAPI generada conservan sus respectivas fuentes canónicas.

El generador `scripts/generate-project-showcase.mjs` transforma esas fuentes sin copiarlas manualmente a componentes Vue. La salida está en `frontend/public/generated/project/`: datos de planificación y equipo, `openapi.json` y `diagrams/*.svg`. Son artefactos derivados, no documentos editables como fuente primaria. Los SVG de PlantUML y Structurizr se generan fuera del tiempo de ejecución del frontend cuando se configuran sus herramientas locales. La vista de API consume OpenAPI mediante una interfaz propia, no Swagger UI.

`frontend/src/modules/project-showcase/` contiene las páginas y el acceso a los datos derivados. La base compartida usa Vue 3 y TypeScript; los cambios del router global se coordinan con su responsable.

## Actualización durante el ciclo del sprint

La planificación se mantiene viva. El objetivo es poder comparar **planificado** contra **realizado**.

| Momento | `status` | Qué se registra |
| --- | --- | --- |
| Antes de iniciar | `planned` | Objetivo, alcance, tareas, responsables, ramas, versión, commits esperados y dependencias. |
| Al iniciar | `in_progress` | Fecha o hito de inicio si se acuerda; ajustes de alcance previos al arranque. |
| Durante el sprint | `in_progress` | Cambios relevantes de alcance, responsable, rama o dependencia; tareas bloqueadas o trasladadas. |
| Al cerrar | `completed` | Tareas completadas y no completadas, tareas trasladadas, Pull Requests utilizados, resultado, versión publicada y tag creado. |

Mantener actualizados estos archivos durante el sprint es responsabilidad de Juan Carlos Postigo Cabana, con la información que aporte cada integrante sobre su propia área.

## Relación con el resto de la documentación

- [`docs/requirements/`](../requirements/README.md) define qué debe hacer el sistema. La planificación no redefine requisitos: los referencia por identificador.
- [`docs/architecture/uml/`](../architecture/uml/README.md) contiene el modelo de dominio conceptual y la vista de arquitectura modular por capas que orienta el reparto de trabajo por módulo.
- [`docs/architecture/structurizr/`](../architecture/structurizr/README.md) contiene las vistas estratégicas de contextos delimitados.

Cuando la planificación y la arquitectura discrepen, la arquitectura y los requisitos son la fuente de verdad; la discrepancia se registra en el sprint correspondiente y se corrige en su documento de origen.
