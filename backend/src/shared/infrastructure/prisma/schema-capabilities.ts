import { ServiceUnavailableException } from '@nestjs/common';
import {
  SCHEMA_CAPABILITY_BUNDLES,
  SCHEMA_CHECKS,
  SCHEMA_COLUMNS,
  SCHEMA_ENUMS,
  SCHEMA_FOREIGN_KEYS,
  SCHEMA_UNIQUES,
  type SchemaCapabilityBundle,
} from './schema-capability-bundles.js';
import {
  readSchemaMetadata,
  type SchemaCapabilityClient,
  type SchemaCapabilityRuntime,
  type SchemaMetadata,
} from './schema-capability-metadata.js';
import { canonicalCheck } from './schema-check-expression.js';

export type { SchemaCapabilityBundle } from './schema-capability-bundles.js';
export type { SchemaCapabilityRuntime } from './schema-capability-metadata.js';
export interface KnownSchemaCapabilities {
  readonly status: 'known';
  readonly checkedAt: number;
  /** Missing individual columns are false; do not infer them from a whole bundle. */
  readonly capabilities: Readonly<Record<string, boolean>>;
  readonly bundles: Readonly<Record<SchemaCapabilityBundle, boolean>>;
}
export interface UnknownSchemaCapabilities {
  readonly status: 'unknown';
  readonly checkedAt: number;
  readonly diagnostic: 'METADATA_UNAVAILABLE';
}
export type SchemaCapabilitySnapshot =
  KnownSchemaCapabilities | UnknownSchemaCapabilities;

export class SchemaCapabilityUnavailableException extends ServiceUnavailableException {
  constructor(
    operation: string,
    diagnostic: 'SCHEMA_INCOMPLETE' | 'SCHEMA_UNKNOWN',
  ) {
    super({
      statusCode: 503,
      code: 'SCHEMA_CAPABILITY_UNAVAILABLE',
      operation,
      diagnostic,
      message:
        diagnostic === 'SCHEMA_INCOMPLETE'
          ? 'Operación bloqueada por una actualización pendiente del sistema. Solicite al administrador completar la actualización y vuelva a intentarlo.'
          : 'No se pudo verificar la disponibilidad de esta operación. Vuelva a intentarlo; si persiste, contacte al administrador.',
    });
  }
}

/** Only explicit PostgreSQL undefined-column/table codes, including native cause envelopes. */
function isSchemaReadFailure(error: unknown): boolean {
  const seen = new Set<object>();
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error);
    const value = error as {
      code?: unknown;
      sqlState?: unknown;
      cause?: unknown;
    };
    if (
      [value.code, value.sqlState].some(
        (code) => code === '42703' || code === '42P01',
      )
    )
      return true;
    error = value.cause;
  }
  return false;
}

const sameColumns = (actual: readonly string[], expected: readonly string[]) =>
  actual.length === expected.length &&
  actual.every((name, i) => name === expected[i]);

/** Accept only the two deparses of the migration's text IN checks. Not label substring matching. */
function enumCheck(
  expression: string | null,
  column: string,
  values: readonly string[],
): boolean {
  if (expression === null) return false;
  const normalized = expression
    .split(/('(?:''|[^'])*')/)
    .map((part, index) =>
      index % 2 ? part : part.replace(/::text\b/g, '').replace(/[\s()"]/g, ''),
    )
    .join('');
  const labels = values.map((v) => `'${v}'`).join(',');
  return (
    normalized === `${column}=ANYARRAY[${labels}]` ||
    normalized === `${column}IN${labels}`
  );
}

function evaluate(
  metadata: SchemaMetadata,
  checkedAt: number,
): KnownSchemaCapabilities {
  const capabilities: Record<string, boolean> = {};
  for (const [table, columns] of Object.entries(SCHEMA_COLUMNS)) {
    capabilities[`table:${table}`] = metadata.tables.includes(table);
    for (const [name, expected] of Object.entries(columns)) {
      capabilities[`column:${table}.${name}`] =
        metadata.tables.includes(table) &&
        metadata.columns.some(
          (c) =>
            c.table === table &&
            c.name === name &&
            c.type === expected.type &&
            c.nullable === expected.nullable,
        );
    }
  }
  for (const e of SCHEMA_ENUMS) {
    capabilities[`enum:${e.table}.${e.column}`] = metadata.constraints.some(
      (c) =>
        c.table === e.table &&
        c.kind === 'c' &&
        c.validated &&
        sameColumns(c.columns, [e.column]) &&
        enumCheck(c.expression, e.column, e.values),
    );
  }
  for (const check of SCHEMA_CHECKS) {
    const expected = canonicalCheck(check.expression);
    capabilities[`check:${check.key}`] = expected !== null && metadata.constraints.some(c =>
      c.table === check.table && c.kind === 'c' && c.validated &&
      canonicalCheck(c.expression) === expected,
    );
  }
  for (const u of SCHEMA_UNIQUES) {
    capabilities[`unique:${u.name}`] = metadata.constraints.some(
      (c) =>
        c.table === u.table &&
        c.kind === u.kind &&
        c.validated &&
        !c.deferred &&
        sameColumns(c.columns, u.columns),
    );
  }
  for (const f of SCHEMA_FOREIGN_KEYS) {
    capabilities[`foreignKey:${f.table}_${f.column}_fkey`] =
      metadata.constraints.some(
        (c) =>
          c.table === f.table &&
          c.kind === 'f' &&
          c.validated &&
          !c.deferred &&
          sameColumns(c.columns, [f.column]) &&
          c.targetSchema === 'public' &&
          c.target === f.target &&
          sameColumns(c.targetColumns, ['id']) &&
          c.onDelete === 'r' &&
          c.onUpdate === 'c',
      );
  }
  const bundles = Object.fromEntries(
    Object.entries(SCHEMA_CAPABILITY_BUNDLES).map(([name, requirements]) => [
      name,
      requirements.every((key) => capabilities[key] === true),
    ]),
  ) as Record<SchemaCapabilityBundle, boolean>;
  return Object.freeze({
    status: 'known',
    checkedAt,
    capabilities: Object.freeze(capabilities),
    bundles: Object.freeze(bundles),
  });
}

/** One catalog snapshot per provider (and therefore per Nest application). */
export class SchemaCapabilities {
  private pending?: Promise<SchemaCapabilitySnapshot>;
  private startup?: Promise<KnownSchemaCapabilities>;

  constructor(
    private readonly client: SchemaCapabilityClient,
    private readonly now = Date.now,
  ) {}

  async snapshot(
    _runtime?: SchemaCapabilityRuntime,
  ): Promise<SchemaCapabilitySnapshot> {
    return (this.pending ??= this.inspect());
  }

  /** Fail closed before jobs and HTTP; never infer a mismatch from a failed read. */
  preflight(runtime?: SchemaCapabilityRuntime): Promise<KnownSchemaCapabilities> {
    // El mantenimiento bajo locks debe inspeccionar en su propia sesión, sin snapshot global.
    if (runtime) return this.verifyStartup(runtime);
    return (this.startup ??= this.verifyStartup());
  }

  private async verifyStartup(runtime?: SchemaCapabilityRuntime): Promise<KnownSchemaCapabilities> {
    const inspected = runtime ? await this.inspect(runtime) : await this.snapshot();
    if (inspected.status === 'unknown') {
      const error = new SchemaCapabilityUnavailableException('startup', 'SCHEMA_UNKNOWN');
      error.message = 'SCHEMA_UNKNOWN: METADATA_UNAVAILABLE';
      throw error;
    }
    const snapshot = inspected;
    const missing = Object.entries(snapshot.bundles)
      .filter(([, available]) => !available)
      .map(([name]) => name);
    if (missing.length) {
      const error = new SchemaCapabilityUnavailableException('startup', 'SCHEMA_INCOMPLETE');
      // Names come only from the fixed, application-owned bundle list.
      error.message = `SCHEMA_INCOMPLETE: ${missing.join(', ')}`;
      throw error;
    }
    return snapshot;
  }

  async assert(
    bundle: SchemaCapabilityBundle,
    operation: string,
    runtime?: SchemaCapabilityRuntime,
  ): Promise<KnownSchemaCapabilities> {
    const snapshot = this.requireKnown(await this.snapshot(runtime), operation);
    if (!snapshot.bundles[bundle])
      throw new SchemaCapabilityUnavailableException(
        operation,
        'SCHEMA_INCOMPLETE',
      );
    return snapshot;
  }

  /** SQLSTATE alone cannot prove schema drift after the startup snapshot. */
  async rethrowAfterRollback(
    error: unknown,
    bundles: readonly SchemaCapabilityBundle[],
    operation: string,
  ): Promise<never> {
    if (!isSchemaReadFailure(error)) throw error;
    const snapshot = this.requireKnown(await this.snapshot(), operation);
    if (bundles.some((bundle) => !snapshot.bundles[bundle]))
      throw new SchemaCapabilityUnavailableException(
        operation,
        'SCHEMA_INCOMPLETE',
      );
    throw error;
  }

  /** Read using the startup snapshot; never retry SQL or re-inspect on failures. */
  async read<T>(
    bundle: SchemaCapabilityBundle,
    operation: string,
    primary: (snapshot: KnownSchemaCapabilities) => Promise<T>,
    fallback: (snapshot: KnownSchemaCapabilities) => Promise<T>,
  ): Promise<T> {
    const snapshot = this.requireKnown(await this.snapshot(), operation);
    return snapshot.bundles[bundle] ? primary(snapshot) : fallback(snapshot);
  }

  private requireKnown(
    snapshot: SchemaCapabilitySnapshot,
    operation: string,
  ): KnownSchemaCapabilities {
    if (snapshot.status === 'unknown')
      throw new SchemaCapabilityUnavailableException(
        operation,
        'SCHEMA_UNKNOWN',
      );
    return snapshot;
  }

  private async inspect(runtime?: SchemaCapabilityRuntime): Promise<SchemaCapabilitySnapshot> {
    try {
      return evaluate(
        await readSchemaMetadata(this.client, runtime ?? this.client.runtime()),
        this.now(),
      );
    } catch {
      // Indeterminate is pinned too: the application cannot start on this snapshot.
      return Object.freeze({
        status: 'unknown',
        checkedAt: this.now(),
        diagnostic: 'METADATA_UNAVAILABLE',
      });
    }
  }
}
