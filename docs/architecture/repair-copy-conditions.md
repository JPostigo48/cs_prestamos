# Condición física histórica: diagnóstico, no correctivo

Desde `backend/`, `npm run repair:copy-conditions -- --dry-run` obtiene exclusivamente conteos de ejemplares y APTO en una transacción READ ONLY. No lee identificadores ni historias. No ejecutar durante verificaciones offline: requiere destino de BD.

La antigua aplicación masiva APTO fue retirada: `--apply` se rechaza antes de cargar configuración o conectar. Una condición dañada, perdida, robada o desconocida no puede declararse APTO por omisión. Los conteos no autorizan ni identifican filas a corregir. Para una corrección puntual futura se necesitan alcance explícito, aprobación y nueva implementación con validación física en el momento de ejecución.

La reparación parcial de columnas y CHECK de versiones de reglas es histórica: SQL sin modificaciones y vista offline `node prisma/scripts/repair/rule-suspension.mjs --print`; la entrada de aplicación permanece deshabilitada. No se aplica ni se certifica sobre PostgreSQL real en esta fase.
