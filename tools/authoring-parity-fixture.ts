/**
 * authoring-parity-fixture — the ONE shared meta-projection path for the
 * entity-authoring-parity surface. Used by BOTH the golden extractor and
 * the TS reference testee: if the two paths diverge, calibration fails.
 *
 * The measured unit is the REAL TS authoring chain: entities declared in
 * the decorated-class form (decorators + capability mixins), the runtime
 * meta read through `getEntityPersistenceMeta` — exactly what every dal
 * consumer resolves. The canonical projection is the parity vocabulary:
 * per-column facts + assembly order, nothing volatile (all deterministic
 * by construction — this surface never touches a database).
 *
 * The census entities cover the authoring capability space:
 *   customer-full     — Auditable+Deletable, the ratified example shape
 *                       enriched with inference coverage (int/decimal/bool/
 *                       datetime/plain-convention fields)
 *   apikey-audit-only — Auditable alone — hard-delete shape
 *   telemetry-plain   — EntityBase alone — capability-free composition
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import { Entity, Column, Key, Unique } from "../../primebrick-dal-v3/dist/meta/entity-decorators.js";
import { Auditable, Deletable, EntityBase } from "../../primebrick-dal-v3/dist/entities/entity-base.js";
import { getEntityPersistenceMeta } from "../../primebrick-dal-v3/dist/meta/entity-decorators.js";
import { extractEntityAnnotations, lookupEntityAnnotation } from "../../primebrick-dal-v3/dist/meta/entity-annotation-extract.js";
import { resolvePgTypeForSchema } from "../../primebrick-dal-v3/dist/meta/entity-ts-to-pg.js";

// ── census entity 1 — full capability, the ratified shape + inference coverage
@Entity("customer", "crm")
export class CustomerEntity extends Deletable(Auditable(EntityBase)) {
  @Key() @Column({ pgType: "uuid" }) uuid!: string;
  @Unique() @Column({ length: 100, nullable: false }) vat_number!: string;
  @Column({ nullable: true }) notes?: string;
  @Column({ nullable: false }) label!: string; // bare string → text
  @Column({ nullable: false }) line_count!: bigint; // bigint → int8
  @Column({ nullable: false }) active!: boolean;
  @Column({ nullable: false }) placed_at!: Date;
}

// ── census entity 2 — audit-only composition (hard delete)
@Entity("api_key", "iam")
export class ApiKeyEntity extends Auditable(EntityBase) {
  @Key() @Column({ pgType: "uuid" }) uuid!: string;
  @Column({ length: 16, nullable: false }) prefix!: string;
}

// ── census entity 3 — capability-free composition
@Entity("telemetry", "ops")
export class TelemetryEntity extends EntityBase {
  @Key() @Column({ pgType: "uuid" }) uuid!: string;
  @Column({ pgType: "jsonb", nullable: false }) payload!: string;
}

export const PARITY_ENTITIES: Record<string, never> = {
  customer: CustomerEntity as never,
  apikey: ApiKeyEntity as never,
  telemetry: TelemetryEntity as never,
};

interface ParityColumn {
  name: string;
  pg_type: string;
  nullable: boolean;
  key: boolean;
  unique: boolean;
  audit: string | null;
  deletable: string | null;
  ref: string | null;
  default_sql: string | null;
  length: number | null;
}

/** The canonical parity projection — the vocabulary both languages project
 *  into. The type resolution runs through the REAL production schema chain:
 *  static annotation extraction + resolvePgTypeForSchema — the same chain
 *  the migrations pipeline consumes (runtime inference degrades on erased
 *  annotations; the production truth is the static chain). Roles/refs/
 *  nullable/unique/key come from the runtime meta — faithful by construction.
 *  audit/deletable normalize to the lower-case discriminant. */
export async function projectAuthoringMeta(ctor: never): Promise<Record<string, unknown>> {
  const meta = getEntityPersistenceMeta(ctor);
  const annots = await extractEntityAnnotations("tools/authoring-parity-fixture.ts");
  const entityClassName = (meta as never as { entityClassName: string }).entityClassName;
  const cols = meta.columns as Record<string, Record<string, unknown>>;
  const columns: ParityColumn[] = [];
  for (const [name, c] of Object.entries(cols)) {
    const pgType = resolvePgTypeForSchema({
      sqlName: name,
      propertyKey: c.propertyKey as string,
      isKey: c.isKey as boolean,
      explicitPgType: c.pgType as string | undefined,
      jsType: c.jsType as never,
      length: c.length as number | undefined,
      precision: c.precision as number | undefined,
      scale: c.scale as number | undefined,
      auditableType: c.auditableType as string | undefined,
      deletableType: c.deletableType as string | undefined,
      keyGenerated: undefined,
      annotation: lookupEntityAnnotation(annots, entityClassName, c.propertyKey as string),
    } as never);
    columns.push({
      name: (c.sqlName as string) ?? name,
      pg_type: pgType,
      nullable: Boolean(c.nullable),
      key: Boolean(c.isKey),
      unique: Boolean(c.isUnique),
      audit: c.auditableType ? String(c.auditableType).toLowerCase() : null,
      deletable: c.deletableType ? String(c.deletableType).toLowerCase() : null,
      ref: (c.refEntity as string) ?? (c.ref as string) ?? null,
      default_sql: (c.defaultSql as string) ?? null,
      length: (c.length as number) ?? null,
    });
  }
  return {
    entity_class: (ctor as unknown as { name: string }).name,
    table: (meta as never as { tableName: string }).tableName,
    schema: (meta as never as { tableSchema: string }).tableSchema,
    columns,
  };
}

export async function executeParityCase(entityKey: string): Promise<Record<string, unknown>> {
  const ctor = PARITY_ENTITIES[entityKey];
  if (!ctor) throw new Error(`unknown census entity ${entityKey}`);
  return projectAuthoringMeta(ctor as never);
}
