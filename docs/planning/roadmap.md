---
document: roadmap
version: v0.0.1
status: in_progress
owner: Juan Carlos Postigo Cabana
---

# Roadmap: tres sprints académicos

Este roadmap organiza retrospectivamente las once entregas del equipo; no asigna commits a entregas ni sustituye la [convención Git](git-workflow.md). Las fechas y contribuciones individuales constan en [avances académicos](academic-progress.md). Los nombres de versión de los documentos técnicos antiguos son objetivos históricos, no pruebas de publicación.

## Progresión

| Sprint | Fase | Entregas | Propósito y resultado documentado | Estado |
| --- | --- | --- | --- | --- |
| [0](sprints/sprint-00.md) | 1 — análisis, diseño y base tecnológica | T1, T2, T3, E1 | Requisitos, modelo de dominio, arquitectura, backend y persistencia inicial, prototipos. | Antecedentes documentados; cierre formal no confirmado. |
| [1](sprints/sprint-01.md) | 2 — desarrollo e integración | T4, T5, T6, E2 | Contrato de API, inventario, backend modular, interfaces por rol e integración. La mayoría de funcionalidades ya existía al terminar esta fase. | Antecedentes documentados; presentación de E2 no confirmada por las fuentes consultadas. |
| [2](sprints/sprint-02.md) | 3 — consolidación, optimización y culminación | T7, T8, E3 | Historiales y consultas; cierre, sanciones y restricciones; optimización, herramientas y preparación del informe final. | Preparación de E3; presentación y aprobación no confirmadas. |

## Diferencia respecto del plan técnico inicial

El plan original separaba un primer flujo funcional de un período técnico adicional para reglas de dominio. La cronología académica efectiva integra el primer flujo y la mayoría de funcionalidades en Fase 2, y sitúa las reglas, historiales y optimización en Fase 3; no existe un cuarto sprint académico. Los criterios útiles del plan original, incluidas superposición de préstamos, historial inmutable de reglas y sanciones, términos versionados y control de acceso, se conservan como contexto histórico o trabajo de consolidación en [Sprint 2](sprints/sprint-02.md), no como promesas de implementación total. Las decisiones pendientes siguen bajo sus documentos canónicos de [requisitos](../requirements/README.md) y [arquitectura](../architecture/uml/README.md).

## Project Showcase — línea transversal

Project Showcase documenta el proceso y no sustituye el sistema de préstamos. `/project`, `/project/sprints`, `/project/architecture`, `/project/api`, `/project/data`, `/project/team` y `/project/git` muestran información derivada de fuentes versionadas. La vista Git solo debe mostrar ramas, Pull Requests y tags acreditados. El [backlog](backlog.md) mantiene los identificadores `PLAN-01` a `PLAN-20` sin renumerar, con trabajo pendiente diferenciado del realizado.

El [generador](../../scripts/generate-project-showcase.mjs) lee los tres archivos de sprint, el backlog, el flujo Git y la cronología académica, además de OpenAPI y diagramas. Sus salidas en `frontend/public/generated/project/` son derivadas: la regeneración queda delegada y no se ejecuta al actualizar esta documentación.

## Funcionalidades y decisiones posteriores

El [backlog](backlog.md#elementos-sin-versión-asignada) conserva sin versión asignada el procedimiento de verificación institucional y las decisiones sobre límites, confianza, apelaciones, consecuencias y composición de términos. Su presencia no acredita que estén aprobadas o implementadas.

## Estado de versiones

| Identificador | Significado documental |
| --- | --- |
| `v0.0.1`, `v0.1.0`, `v0.2.0` | Objetivos del plan técnico original, no correspondencia obligatoria con una entrega académica. |
| `v0.2.7` | Integración local no publicada descrita en [CHANGELOG](../../CHANGELOG.md); no es constancia de release, despliegue, presentación académica ni aprobación. |

El [flujo Git](git-workflow.md) conserva su convención histórica de ramas, prefijos y tags como política; no se reescribe a partir del calendario académico.
