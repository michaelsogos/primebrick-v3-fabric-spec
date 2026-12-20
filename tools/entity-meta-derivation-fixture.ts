/**
 * entity-meta-derivation-fixture — the ONE shared scenario-execution path
 * for the meta-derivation surface (W6): extractor and reference testee both
 * consume it — divergence condemned by construction.
 *
 * The contract measured: given a language-neutral entity DECLARATION
 * (wire-shaped snake_case data), derive the persistence meta — the complete
 * inventory of columns/facts the decorators produce. Pure function: no DB,
 * no HTTP, no services — extraction is deterministic by construction.
 *
 * The TS reference materializes the declaration into a decorator class
 * imperatively (decorators are plain functions — entity-decorators.ts) and
 * runs the REAL getEntityPersistenceMeta. Python must derive the same
 * output from the same document — or fail, which is the measured truth
 * of the conformance frontier.
 */
import {
  Entity, Column, Key, Unique, Calculated, Ref,
  FieldSecured, IanaOf, SequenceField, AuditableField,
  getEntityPersistenceMeta,
} from "../../primebrick-dal-v3/src/meta/entity-decorators.ts";

export interface ColumnDeclDoc {
  property_key: string;
  sql_name: string;
  pg_type?: string;
  nullable?: boolean;
  key?: boolean;
  unique?: boolean;
  length?: number;
  write_mode?: "full" | "once" | "only";
  field_secured?: boolean;
  personal_data?: boolean;
  iana_of?: string;
  sequence?: { pattern: string; step: string; start: string };
  calculated?: string;
  ref?: string;
  auditable?: string;
}

export interface EntityDeclDoc {
  table_name: string;
  schema?: string;
  columns: ColumnDeclDoc[];
}

/** bigint-safe deterministic serializer — volatile-free by construction
 *  (pure derivation); bigint becomes tagged decimal-digits per golden format. */
export function serializeMeta(value: unknown): unknown {
  if (typeof value === "bigint") return { k: "bigint", v: value.toString() };
  if (Array.isArray(value)) return value.map(serializeMeta);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : 1)) {
      if (v === undefined) continue;
      if (typeof v === "function") continue;
      out[k] = serializeMeta(v);
    }
    return out;
  }
  return value;
}

/** Materialize a decorator class from the wire-shaped declaration and run
 *  the real derivation. THIS is the measured contract seam. */
export function deriveFromDeclDoc(doc: EntityDeclDoc): unknown {
  const ctor = function (this: unknown) {} as never;
  Object.defineProperty(ctor, "name", { value: "FixtureEntity" });
  const proto = ctor.prototype as object;
  for (const col of doc.columns) {
    if (col.calculated) {
      Calculated(col.calculated)(proto, col.property_key);
      continue;
    }
    const opts: Record<string, unknown> = { sqlName: col.sql_name };
    if (col.pg_type) opts.pgType = col.pg_type;
    if (col.nullable !== undefined) opts.nullable = col.nullable;
    if (col.length !== undefined) opts.length = col.length;
    if (col.write_mode) opts.writeMode = col.write_mode;
    if (col.key) {
      Key(opts as never)(proto, col.property_key);
    } else {
      Column(opts as never)(proto, col.property_key);
    }
    if (col.unique) Unique()(proto, col.property_key);
    if (col.field_secured) FieldSecured({ personal_data: col.personal_data ?? false })(proto, col.property_key);
    if (col.iana_of) IanaOf(col.iana_of)(proto, col.property_key);
    if (col.sequence) {
      SequenceField({
        pattern: col.sequence.pattern,
        step: BigInt(col.sequence.step),
        start: BigInt(col.sequence.start),
      } as never)(proto, col.property_key);
    }
    if (col.ref) Ref(col.ref)(proto, col.property_key);
    if (col.auditable) AuditableField(col.auditable as never)(proto, col.property_key);
  }
  Entity(doc.table_name, doc.schema ?? "fixture")(ctor as never);
  const meta = getEntityPersistenceMeta(ctor as never);
  return serializeMeta(meta);
}

/** The census of vocabulary scenarios — the MP families made measurable.
 *  Each id carries its marker so the matrix row is self-documenting. */
export const SCENARIOS: { id: string; decl: EntityDeclDoc }[] = [
  {
    id: "field-secured/personal-data-autoderive",
    decl: {
      table_name: "probe_secured",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "secretNote", sql_name: "secret_note", pg_type: "text", field_secured: true, personal_data: true },
      ],
    },
  },
  {
    id: "iana-pair/instant-zone-binding",
    decl: {
      table_name: "probe_iana",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "startsAt", sql_name: "starts_at", pg_type: "timestamptz" },
        { property_key: "startsAtTz", sql_name: "starts_at_tz", pg_type: "text", iana_of: "startsAt" },
      ],
    },
  },
  {
    id: "sequence-field/counter-binding",
    decl: {
      table_name: "probe_seq",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", sequence: { pattern: "PRB-{seq:4}", step: "1", start: "1" } },
      ],
    },
  },
  {
    id: "write-once/write-mode-declared",
    decl: {
      table_name: "probe_once",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "imprint", sql_name: "imprint", pg_type: "text", write_mode: "once" },
      ],
    },
  },
  {
    id: "calculated/expression-column",
    decl: {
      table_name: "probe_calc",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "note", sql_name: "note", pg_type: "text" },
        { property_key: "upperNote", sql_name: "upper_note", calculated: "upper(note)" },
      ],
    },
  },
  {
    id: "foreign-key/ref-binding",
    decl: {
      table_name: "probe_fk",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ownerId", sql_name: "owner_id", pg_type: "uuid", ref: "probe_owner" },
      ],
    },
  },
  {
    id: "audit-autoderive/auditable-fields",
    decl: {
      table_name: "probe_audit",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", auditable: "created_at" },
        { property_key: "updatedAt", sql_name: "updated_at", pg_type: "timestamptz", auditable: "updated_at" },
      ],
    },
  },
  {
    id: "unique-index/constraint-binding",
    decl: {
      table_name: "probe_unique",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "email", sql_name: "email", pg_type: "text", unique: true },
      ],
    },
  },
];
