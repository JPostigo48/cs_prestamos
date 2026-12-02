# Índice de documentación

La documentación mantenida manualmente se consulta desde esta raíz. Los requisitos describen política y comportamiento esperado; los documentos de arquitectura distinguen contratos de implementación de cortes históricos. Una revisión documental no publica términos ni certifica despliegue.

| Área | Entrada | Alcance |
| --- | --- | --- |
| Requisitos | [Índice de requisitos](requirements/README.md) | [Términos publicables](requirements/terms-and-conditions.md), [invariantes técnicos](requirements/business-rules.md) y [confianza](requirements/trust-model.md). |
| Arquitectura | [Publicaciones](architecture/public-terms.md), [settings](architecture/reservation-settings-api.md), [vencimiento](architecture/reservation-expiry.md) | Implementación y cortes fechados; no reemplazan políticas publicadas. |
| Integración | [Contratos de préstamos](development/loans-contracts.md), [verificación de integración](development/loan-integration-verification.md) | Contratos y evidencias con alcance temporal. |
| Operaciones | [Base de datos](operations/database.md), [reparación de ejemplares](architecture/repair-copy-conditions.md) | Procedimiento actual; no autoriza escrituras. |
| Contratos internos | [Episodios históricos](architecture/loan-episodes-integration.md), [scheduler](architecture/overdue-scheduler-contract.md) | Arquitectura y límites; el segundo documenta el corte v0.2.5. |
| Planificación | [Índice de planificación](planning/README.md) | Decisiones y sprints históricos, no instrucciones vigentes por defecto. |

## Artefactos técnicos que permanecen con el código

- [Compatibilidad de préstamos](../backend/src/modules/loans/SCHEMA-COMPATIBILITY.md), [inventario](../backend/src/modules/inventory/SCHEMA-COMPATIBILITY.md), [cliente compartido](../frontend/src/shared/api/SCHEMA-CLIENT-CONTRACT.md) y contratos junto a cada módulo: son matrices operativas de capacidades y consumidores, no guías manuales generales; su proximidad al código facilita mantenerlos sincronizados.
- [OpenAPI generado](../backend/openapi.json), catálogos generados, UML/Structurizr técnicos, fixtures, migraciones, ledger y snapshots permanecen en sus rutas: los consumen herramientas o preservan evidencia histórica. No son fuentes editoriales de términos ni se editan para este traslado.

Los informes históricos no se reescriben para afirmar validación nueva. La vista pública y los diálogos de aceptación/consulta comparten un renderer seguro para el Markdown recibido de la API; las pruebas sintéticas no acreditan publicaciones anteriores reales.
