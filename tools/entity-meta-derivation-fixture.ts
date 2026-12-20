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
  CloneField, DeletableField, OwnershipEdge, Partition, Retention,
  Index, ForeignKey, AuditTrail, UniqueIndex, ReasonOf, PartitionChildOf,
  ColumnDefault,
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
  clone?: boolean;
  deletable?: boolean;
  ownership_edge?: string;
  partition?: boolean;
  retention?: string;
  index?: boolean;
  foreign_key?: string | { table: string; target_partitioned?: boolean; target_no_key?: boolean };
  /** W6.3 — named unique group membership (class-level @UniqueIndex family). */
  unique_group?: { name: string; order: number };
  /** W6.3 — sequence tz declaration pass-through. */
  sequence_tz?: string;
  /** W6.3 — deliberate calculated/physical conflict: Calculated is applied
   *  FIRST, then the physical registration — the triggering order. */
  also_physical?: boolean;
  /** W6.4 — @ReasonOf binding: parent field property name (class-internal). */
  reason_of?: string;
  /** W6.5 — raw SQL DEFAULT expression (verbatim escape hatch). */
  default_sql?: string;
  /** W6.5 — closed-set uuid default: the ColumnDefault enum member name. */
  default_enum?: "UUID_V4_DEFAULT_GENERATED" | "UUID_V7_DEFAULT_GENERATED";
  /** W7.1 — numeric type modifiers (never in the pg_type string by contract). */
  precision?: number;
  scale?: number;
}

export interface EntityDeclDoc {
  table_name: string;
  schema?: string;
  audit_trail?: boolean;
  events?: false | { except: string[] };
  /** W6.3 — class-level @UniqueIndex specs. */
  unique_indexes?: { name: string; where?: string; alive_only?: boolean; nulls_not_distinct?: boolean }[];
  /** W6.3 — class-level @Index specs. */
  index_specs?: { name: string; columns: { name: string }[]; where?: string }[];
  /** W6.4 — class-level @PartitionChildOf: parent materializes with uuid Key
   *  + `code` text column (covers custom parent_ref); parent_not_entity skips
   *  the Entity decoration for the negative. */
  partition_child_of?: { parent_table: string; ref: string; parent_ref?: string; parent_not_entity?: boolean };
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
/** FK targets materialize once per table name — the decorator references a
 *  class, the wire document references a table name; the fixture bridges. */
function materializeFkTarget(tableName: string, schema: string, opts?: { partitioned?: boolean; noKey?: boolean }): Function {
  const target = function (this: unknown) {} as never;
  Object.defineProperty(target, "name", { value: `Target_${tableName}` });
  // W6.5 fidelity correction — same @Key() contract defect fixed in the main path.
  if (!opts?.noKey) {
    Key()(target.prototype as object, "uuid");
    Column({ sqlName: "uuid", pgType: "uuid" } as never)(target.prototype as object, "uuid");
  }
  if (opts?.partitioned) {
    Column({ sqlName: "ts", pgType: "timestamptz" } as never)(target.prototype as object, "ts");
    Partition()(target.prototype as object, "ts");
  }
  Entity(tableName, schema)(target as never);
  return target as unknown as Function;
}

/** W6.4 — @PartitionChildOf parents materialize once per table name: always
 *  uuid Key + `code` text (custom parentRef target) + partitioned time axis
 *  (the realistic shape — a child-of declaration only makes sense under a
 *  partitioned parent). parent_not_entity skips the Entity decoration. */
function materializeChildOfParent(tableName: string, schema: string, notEntity?: boolean): Function {
  const parent = function (this: unknown) {} as never;
  Object.defineProperty(parent, "name", { value: `Parent_${tableName}` });
  Key()(parent.prototype as object, "uuid");
  Column({ sqlName: "uuid", pgType: "uuid" } as never)(parent.prototype as object, "uuid");
  Column({ sqlName: "code", pgType: "text" } as never)(parent.prototype as object, "code");
  Column({ sqlName: "ts", pgType: "timestamptz" } as never)(parent.prototype as object, "ts");
  Partition()(parent.prototype as object, "ts");
  if (!notEntity) Entity(tableName, schema)(parent as never);
  return parent as unknown as Function;
}

/** Materialize the declaration into the real decorator class — extracted as
 *  a standalone export in W6.5 so the end-to-end SQL proof consumes the SAME
 *  materialization path the census measures (never a parallel construction). */
export function materializeEntityClass(doc: EntityDeclDoc): Function {
  const ctor = function (this: unknown) {} as never;
  Object.defineProperty(ctor, "name", { value: "FixtureEntity" });
  const proto = ctor.prototype as object;
  const schema = doc.schema ?? "fixture";
  const fkTargets = new Map<string, Function>();
  for (const col of doc.columns) {
    if (col.calculated) {
      Calculated(col.calculated)(proto, col.property_key);
      if (!col.also_physical) continue;
      // W6.3 — deliberate conflict: the physical registration lands AFTER
      // Calculated, the only order that triggers the derivation refusal.
    }
    const opts: Record<string, unknown> = { sqlName: col.sql_name };
    if (col.pg_type) opts.pgType = col.pg_type;
    if (col.nullable !== undefined) opts.nullable = col.nullable;
    if (col.length !== undefined) opts.length = col.length;
    if (col.write_mode) opts.writeMode = col.write_mode;
    if (col.precision !== undefined) opts.precision = col.precision;
    if (col.scale !== undefined) opts.scale = col.scale;
    if (col.default_sql !== undefined) opts.defaultSql = col.default_sql;
    if (col.default_enum !== undefined) opts.default = ColumnDefault[col.default_enum];
    // W6.5 fidelity correction — @Key() accepts ONLY generated/defaultSql by
    // contract (entity-decorators.ts:792): pgType/sqlName passed to it were
    // silently dropped since W6.0 and every "uuid" key derived int8-identity.
    // The real declaration shape is two decorators: Key() for the key facet,
    // Column(opts) for type/nullability/storage facts.
    if (col.key) Key()(proto, col.property_key);
    Column(opts as never)(proto, col.property_key);
    if (col.unique) Unique()(proto, col.property_key);
    if (col.unique_group) Unique(col.unique_group.name, col.unique_group.order)(proto, col.property_key);
    if (col.field_secured) FieldSecured({ personal_data: col.personal_data ?? false })(proto, col.property_key);
    if (col.iana_of) IanaOf(col.iana_of)(proto, col.property_key);
    if (col.sequence) {
      SequenceField({
        pattern: col.sequence.pattern,
        step: BigInt(col.sequence.step),
        start: BigInt(col.sequence.start),
        ...(col.sequence_tz !== undefined ? { tz: col.sequence_tz } : {}),
      } as never)(proto, col.property_key);
    }
    if (col.ref) Ref(col.ref)(proto, col.property_key);
    if (col.auditable) AuditableField(col.auditable as never)(proto, col.property_key);
    if (col.clone) CloneField()(proto, col.property_key);
    if (col.deletable) DeletableField()(proto, col.property_key);
    if (col.ownership_edge) OwnershipEdge(col.ownership_edge)(proto, col.property_key);
    if (col.partition) Partition()(proto, col.property_key);
    if (col.retention) Retention(col.retention)(proto, col.property_key);
    if (col.index) Index()(proto, col.property_key);
    if (col.reason_of !== undefined) ReasonOf(col.reason_of)(proto, col.property_key);
    if (col.foreign_key) {
      const fk = typeof col.foreign_key === "string" ? { table: col.foreign_key } : col.foreign_key;
      const cacheKey = `${fk.table}|${fk.target_partitioned ? "P" : ""}${fk.target_no_key ? "K" : ""}`;
      if (!fkTargets.has(cacheKey)) fkTargets.set(cacheKey, materializeFkTarget(fk.table, schema, { partitioned: fk.target_partitioned, noKey: fk.target_no_key }));
      const target = fkTargets.get(cacheKey)!;
      ForeignKey(() => target as never)(proto, col.property_key);
    }
  }
  for (const uq of doc.unique_indexes ?? []) {
    UniqueIndex({ name: uq.name, ...(uq.where !== undefined ? { where: uq.where } : {}), ...(uq.alive_only !== undefined ? { aliveOnly: uq.alive_only } : {}), ...(uq.nulls_not_distinct !== undefined ? { nullsNotDistinct: uq.nulls_not_distinct } : {}) } as never)(ctor as never);
  }
  for (const ix of doc.index_specs ?? []) {
    Index({ name: ix.name, columns: ix.columns, ...(ix.where !== undefined ? { where: ix.where } : {}) } as never)(ctor as never);
  }
  if (doc.partition_child_of) {
    const pc = doc.partition_child_of;
    const parent = materializeChildOfParent(pc.parent_table, schema, pc.parent_not_entity);
    PartitionChildOf({
      parent: parent as never,
      ref: pc.ref,
      ...(pc.parent_ref !== undefined ? { parentRef: pc.parent_ref } : {}),
    })(ctor as never);
  }
  if (doc.audit_trail) AuditTrail()(ctor as never);
  if (doc.events !== undefined) {
    Entity(doc.table_name, { schema, events: doc.events } as never)(ctor as never);
  } else {
    Entity(doc.table_name, schema)(ctor as never);
  }
  return ctor as unknown as Function;
}

export function deriveFromDeclDoc(doc: EntityDeclDoc): unknown {
  const meta = getEntityPersistenceMeta(materializeEntityClass(doc) as never);
  return serializeMeta(meta);
}


/** Derivation outcome capture — the refusal plane is contract (W6.2).
 *  Positive scenarios yield the meta object unchanged (byte-identical to the
 *  pre-W6.2 shape); a fail-closed validation refusal yields {thrown} with the
 *  exact error text. The harness never sees a testee error for an expected
 *  refusal — the refusal IS the outcome, measured like any other contract. */
export function deriveOutcomeFromDeclDoc(doc: EntityDeclDoc): unknown {
  try {
    return deriveFromDeclDoc(doc);
  } catch (e) {
    return { thrown: String(e) };
  }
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
        { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", auditable: "CREATED_AT" },
        { property_key: "updatedAt", sql_name: "updated_at", pg_type: "timestamptz", auditable: "UPDATED_AT" },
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
  // ── W6.1 — declaration-plane census completion ────────────────────────────
  {
    id: "clone-field/clone-type-binding",
    decl: {
      table_name: "probe_clone",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "title", sql_name: "title", pg_type: "text", clone: true },
      ],
    },
  },
  {
    id: "deletable-field/deletion-tracking",
    decl: {
      table_name: "probe_deletable",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "deletedAt", sql_name: "deleted_at", pg_type: "timestamptz", nullable: true, deletable: true },
      ],
    },
  },
  {
    id: "ownership-edge/user-binding",
    decl: {
      table_name: "probe_ownership",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ownerUuid", sql_name: "owner_uuid", pg_type: "uuid", ownership_edge: "user" },
      ],
    },
  },
  {
    id: "partition-retention/time-axis-lifecycle",
    decl: {
      table_name: "probe_partitioned",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", partition: true, retention: "90 days" },
      ],
    },
  },
  {
    id: "index/naming-derivation",
    decl: {
      table_name: "probe_indexed",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "email", sql_name: "email", pg_type: "text", index: true },
      ],
    },
  },
  {
    id: "foreign-key/physical-constraint",
    decl: {
      table_name: "probe_fkowner",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "targetUuid", sql_name: "target_uuid", pg_type: "uuid", foreign_key: "probe_target" },
      ],
    },
  },
  {
    id: "audit-trail/class-level-facts",
    decl: {
      table_name: "probe_trail",
      audit_trail: true,
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "payload", sql_name: "payload", pg_type: "text" },
      ],
    },
  },
  {
    id: "events-config/except-list",
    decl: {
      table_name: "probe_evt_except",
      events: { except: ["delete"] },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
      ],
    },
  },
  {
    id: "events-config/full-opt-out",
    decl: {
      table_name: "probe_evt_off",
      events: false,
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
      ],
    },
  },
  {
    id: "partition/non-time-axis",
    decl: {
      table_name: "probe_neg_ptype",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "label", sql_name: "label", pg_type: "text", partition: true },
      ],
    },
  },
  {
    id: "partition/multi-column",
    decl: {
      table_name: "probe_neg_pmulti",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz", partition: true },
        { property_key: "ts2", sql_name: "ts2", pg_type: "timestamptz", partition: true },
      ],
    },
  },
  {
    id: "partition/unique-missing-key",
    decl: {
      table_name: "probe_neg_puq",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz", partition: true },
        { property_key: "code", sql_name: "code", pg_type: "text", unique: true },
      ],
    },
  },
  {
    id: "retention/off-partition-column",
    decl: {
      table_name: "probe_neg_roff",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz", partition: true },
        { property_key: "ts2", sql_name: "ts2", pg_type: "timestamptz", retention: "90 days" },
      ],
    },
  },
  {
    id: "retention/non-time-axis",
    decl: {
      table_name: "probe_neg_rtype",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "label", sql_name: "label", pg_type: "text", retention: "90 days" },
      ],
    },
  },
  {
    id: "retention/multi-column",
    decl: {
      table_name: "probe_neg_rmulti",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz", retention: "90 days" },
        { property_key: "ts2", sql_name: "ts2", pg_type: "timestamptz", retention: "30 days" },
      ],
    },
  },
  {
    id: "write-mode/on-audit-facet",
    decl: {
      table_name: "probe_neg_waudit",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "created_at", sql_name: "created_at", pg_type: "timestamptz", auditable: "CREATED_AT", write_mode: "once" },
      ],
    },
  },
  {
    id: "write-mode/on-partition-column",
    decl: {
      table_name: "probe_neg_wpart",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz", partition: true, write_mode: "once" },
      ],
    },
  },
  {
    id: "sequence/on-facet-column",
    decl: {
      table_name: "probe_neg_sfacet",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "created_by", sql_name: "created_by", pg_type: "text", auditable: "CREATED_BY", sequence: { pattern: "X-{seq}", step: "1", start: "0" } },
      ],
    },
  },
  {
    id: "sequence/non-text-storage",
    decl: {
      table_name: "probe_neg_stype",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "num", sql_name: "num", pg_type: "int4", sequence: { pattern: "X-{seq}", step: "1", start: "0" } },
      ],
    },
  },
  {
    id: "iana-of/partner-missing",
    decl: {
      table_name: "probe_neg_imiss",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone", sql_name: "zone", pg_type: "text", iana_of: "nonexistent" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz" },
      ],
    },
  },
  {
    id: "iana-of/partner-not-instant",
    decl: {
      table_name: "probe_neg_itype",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone", sql_name: "zone", pg_type: "text", iana_of: "label" },
        { property_key: "label", sql_name: "label", pg_type: "text" },
      ],
    },
  },
  {
    id: "iana-of/combined-with-sequence",
    decl: {
      table_name: "probe_neg_icombo",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone", sql_name: "zone", pg_type: "text", iana_of: "ts", sequence: { pattern: "X-{seq}", step: "1", start: "0" } },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz" },
      ],
    },
  },
  {
    id: "iana-of/double-binding",
    decl: {
      table_name: "probe_neg_idouble",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone1", sql_name: "zone1", pg_type: "text", iana_of: "ts" },
        { property_key: "zone2", sql_name: "zone2", pg_type: "text", iana_of: "ts" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz" },
      ],
    },
  },
  {
    id: "iana-of/on-facet-column",
    decl: {
      table_name: "probe_neg_ifacet",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "created_by", sql_name: "created_by", pg_type: "text", auditable: "CREATED_BY", iana_of: "ts" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz" },
      ],
    },
  },
  {
    id: "iana-of/non-text-storage",
    decl: {
      table_name: "probe_neg_istorage",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone", sql_name: "zone", pg_type: "int4", iana_of: "ts" },
        { property_key: "ts", sql_name: "ts", pg_type: "timestamptz" },
      ],
    },
  },
  {
    id: "sequence/zero-step",
    decl: {
      table_name: "probe_neg_szstep",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", sequence: { pattern: "X-{seq}", step: "0", start: "0" } },
      ],
    },
  },
  {
    id: "sequence/invalid-tz",
    decl: {
      table_name: "probe_neg_stz",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", sequence: { pattern: "X-{seq}", step: "1", start: "0" }, sequence_tz: "Marte/Olympus" },
      ],
    },
  },
  {
    id: "iana-of/self-binding",
    decl: {
      table_name: "probe_neg_iself",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "zone", sql_name: "zone", pg_type: "text", iana_of: "zone" },
      ],
    },
  },
  {
    id: "calculated/also-physical",
    decl: {
      table_name: "probe_neg_cphys",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "total", sql_name: "total", pg_type: "int4", calculated: "1+1", also_physical: true },
      ],
    },
  },
  {
    id: "unique-index/no-members",
    decl: {
      table_name: "probe_neg_unomem",
      unique_indexes: [{ name: "probe_neg_unomem_uq" }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text" },
      ],
    },
  },
  {
    id: "unique/named-without-class-spec",
    decl: {
      table_name: "probe_neg_unamed",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", unique_group: { name: "probe_neg_unamed_uq", order: 1 } },
      ],
    },
  },
  {
    id: "unique-index/alive-only-non-deletable",
    decl: {
      table_name: "probe_neg_ualive",
      unique_indexes: [{ name: "probe_neg_ualive_uq", alive_only: true }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", unique_group: { name: "probe_neg_ualive_uq", order: 1 } },
      ],
    },
  },
  {
    id: "unique-index/where-unknown-column",
    decl: {
      table_name: "probe_neg_uwhere",
      unique_indexes: [{ name: "probe_neg_uwhere_uq", where: "nonexistent_col IS NOT NULL" }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", unique_group: { name: "probe_neg_uwhere_uq", order: 1 } },
      ],
    },
  },
  {
    id: "unique-index/where-references-deleted-at",
    decl: {
      table_name: "probe_neg_udel",
      unique_indexes: [{ name: "probe_neg_udel_uq", where: "deleted_at IS NULL" }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text", unique_group: { name: "probe_neg_udel_uq", order: 1 } },
      ],
    },
  },
  {
    id: "index/spec-unknown-column",
    decl: {
      table_name: "probe_neg_ixspec",
      index_specs: [{ name: "probe_neg_ixspec_idx", columns: [{ name: "nonexistent" }] }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
      ],
    },
  },
  {
    id: "index/where-unknown-column",
    decl: {
      table_name: "probe_neg_ixwhere",
      index_specs: [{ name: "probe_neg_ixwhere_idx", columns: [{ name: "code" }], where: "ghost_col > 0" }],
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "code", sql_name: "code", pg_type: "text" },
      ],
    },
  },
  {
    id: "foreign-key/target-partitioned",
    decl: {
      table_name: "probe_neg_fkpart",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "tgt_id", sql_name: "tgt_id", pg_type: "uuid", foreign_key: { table: "tgt_part", target_partitioned: true } },
      ],
    },
  },
  {
    id: "foreign-key/no-target-key",
    decl: {
      table_name: "probe_neg_fknokey",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "tgt_id", sql_name: "tgt_id", pg_type: "uuid", foreign_key: { table: "tgt_nokey", target_no_key: true } },
      ],
    },
  },
  // ── W6.4 — reason-of and partition-child-of families ─────────────────────
  {
    id: "reason-of/reason-binding",
    decl: {
      table_name: "probe_ro",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "deletedAt", sql_name: "deleted_at", pg_type: "timestamptz", nullable: true },
        { property_key: "deletedAtReason", sql_name: "deleted_at_reason", pg_type: "text", nullable: true, reason_of: "deletedAt" },
      ],
    },
  },
  {
    id: "partition-child-of/child-binding",
    decl: {
      table_name: "probe_pcchild",
      partition_child_of: { parent_table: "probe_pcparent", ref: "parentUuid" },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentUuid", sql_name: "parent_uuid", pg_type: "uuid" },
      ],
    },
  },
  {
    id: "partition-child-of/custom-parent-ref",
    decl: {
      table_name: "probe_pccustom",
      partition_child_of: { parent_table: "probe_pcparent2", ref: "parentCode", parent_ref: "code" },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentCode", sql_name: "parent_code", pg_type: "text" },
      ],
    },
  },
  {
    id: "reason-of/combined-with-sequence",
    decl: {
      table_name: "probe_neg_roseq",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r", sql_name: "r", pg_type: "text", nullable: true, reason_of: "parentF", sequence: { pattern: "X-{seq}", step: "1", start: "0" } },
      ],
    },
  },
  {
    id: "reason-of/on-facet-column",
    decl: {
      table_name: "probe_neg_rofacet",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "createdBy", sql_name: "created_by", pg_type: "text", nullable: true, auditable: "CREATED_BY", reason_of: "parentF" },
      ],
    },
  },
  {
    id: "reason-of/non-text-storage",
    decl: {
      table_name: "probe_neg_rotype",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r", sql_name: "r", pg_type: "int4", nullable: true, reason_of: "parentF" },
      ],
    },
  },
  {
    id: "reason-of/non-nullable",
    decl: {
      table_name: "probe_neg_ronull",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r", sql_name: "r", pg_type: "text", nullable: false, reason_of: "parentF" },
      ],
    },
  },
  {
    id: "reason-of/parent-missing",
    decl: {
      table_name: "probe_neg_romiss",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "r", sql_name: "r", pg_type: "text", nullable: true, reason_of: "nonexistent" },
      ],
    },
  },
  {
    id: "reason-of/double-binding",
    decl: {
      table_name: "probe_neg_rodbl",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r1", sql_name: "r1", pg_type: "text", nullable: true, reason_of: "parentF" },
        { property_key: "r2", sql_name: "r2", pg_type: "text", nullable: true, reason_of: "parentF" },
      ],
    },
  },
  {
    id: "reason-of/self-binding",
    decl: {
      table_name: "probe_neg_roself",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r", sql_name: "r", pg_type: "text", nullable: true, reason_of: "r" },
      ],
    },
  },
  {
    id: "reason-of/empty-parent",
    decl: {
      table_name: "probe_neg_roempty",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentF", sql_name: "parent_f", pg_type: "text" },
        { property_key: "r", sql_name: "r", pg_type: "text", nullable: true, reason_of: "" },
      ],
    },
  },
  {
    id: "partition-child-of/ref-not-column",
    decl: {
      table_name: "probe_neg_pcrefmiss",
      partition_child_of: { parent_table: "probe_pcparent3", ref: "nonexistent" },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
      ],
    },
  },
  {
    id: "partition-child-of/parentref-not-column",
    decl: {
      table_name: "probe_neg_pcprefmiss",
      partition_child_of: { parent_table: "probe_pcparent4", ref: "parentUuid", parent_ref: "nonexistent" },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentUuid", sql_name: "parent_uuid", pg_type: "uuid" },
      ],
    },
  },
  {
    id: "partition-child-of/parent-not-entity",
    decl: {
      table_name: "probe_neg_pcnotent",
      partition_child_of: { parent_table: "probe_pcplain", ref: "parentUuid", parent_not_entity: true },
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "parentUuid", sql_name: "parent_uuid", pg_type: "uuid" },
      ],
    },
  },
  // ── W6.5 — default/defaultSql family ─────────────────────────────────────
  {
    id: "default/raw-sql-expression",
    decl: {
      table_name: "probe_draw",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "createdOn", sql_name: "created_on", pg_type: "timestamptz", default_sql: "now()" },
        { property_key: "status", sql_name: "status", pg_type: "text", default_sql: "'draft'" },
      ],
    },
  },
  {
    id: "default/enum-v4-on-uuid-key",
    decl: {
      table_name: "probe_dv4",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid", default_enum: "UUID_V4_DEFAULT_GENERATED" },
      ],
    },
  },
  {
    id: "default/auditable-autoderive",
    decl: {
      table_name: "probe_daudit",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", auditable: "CREATED_AT" },
        { property_key: "createdBy", sql_name: "created_by", pg_type: "text", auditable: "CREATED_BY" },
        { property_key: "updatedAt", sql_name: "updated_at", pg_type: "timestamptz", auditable: "UPDATED_AT" },
        { property_key: "updatedBy", sql_name: "updated_by", pg_type: "text", auditable: "UPDATED_BY" },
        { property_key: "version", sql_name: "version", pg_type: "int8", auditable: "VERSION" },
      ],
    },
  },
  {
    id: "default/explicit-overrides-auditable",
    decl: {
      table_name: "probe_dover",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", auditable: "CREATED_AT", default_sql: "now()" },
      ],
    },
  },
  {
    id: "default/auto-uuidv7-key",
    decl: {
      table_name: "probe_dauto",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "payload", sql_name: "payload", pg_type: "text" },
      ],
    },
  },
  {
    id: "default/mutually-exclusive",
    decl: {
      table_name: "probe_neg_dmut",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" },
        { property_key: "ref", sql_name: "ref", pg_type: "uuid", default_sql: "gen_random_uuid()", default_enum: "UUID_V4_DEFAULT_GENERATED" },
      ],
    },
  },
];
