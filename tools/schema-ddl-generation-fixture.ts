/**
 * schema-ddl-generation-fixture — the ONE shared scenario-execution path
 * for the DDL emission surface (W7.1): extractor and reference testee both
 * consume it — divergence condemned by construction.
 *
 * The contract measured: given language-neutral entity DECLARATIONS (the
 * same wire vocabulary as entity-meta-derivation), emit the exact SQL patch
 * bytes the real pipeline produces — materializeEntityClass →
 * buildEntitySnapshot → compareSnapshots against an empty database →
 * buildSqlPatchFromMetaDiff. Pure function: no DB, no services — the
 * database snapshot is the synthetic empty document, so emission is
 * deterministic by construction. The volatile generatedAt stamp is
 * normalized to a constant: the clock is noise, never contract.
 */
import {
  materializeEntityClass,
  type EntityDeclDoc,
} from "./entity-meta-derivation-fixture.ts";
import { buildEntitySnapshot } from "../../primebrick-dal-v3/src/schema-diff/build-entity-snapshot.ts";
import { compareSnapshots } from "../../primebrick-dal-v3/src/schema-diff/schema-snapshot.ts";
import { buildSqlPatchFromMetaDiff } from "../../primebrick-dal-v3/src/schema-diff/emit-sql-patch.ts";

export interface DdlScenarioInput {
  decls: EntityDeclDoc[];
}

/** Emission through the real pipeline — creation plane (empty database).
 *  Refusals never reach this surface by design: invalid declarations are
 *  rejected upstream in meta-derivation (censused there — 41 refusals). */
export function emitPatchFromDecls(input: DdlScenarioInput): unknown {
  const classes = input.decls.map((d) => materializeEntityClass(d));
  // production-resolution path: an annotations-shaped empty map activates
  //  resolvePgTypeForSchema (modifiers applied — varchar(100), numeric(10,2)).
  //  Every census column carries explicit pgType or semantic pins, so the
  //  emitted DDL is byte-identical to the production pipeline output; the
  //  TS-annotation inference itself is censused in the type-mapping surface.
  const annotations = { classes: new Map() };
  const snap = buildEntitySnapshot(classes as never, { annotations: annotations as never }, "2026-01-01T00:00:00.000Z");
  const emptyDb = { version: 1, generatedAt: "2026-01-01T00:00:00.000Z", source: "database", tables: {} } as never;
  const diff = compareSnapshots(snap, emptyDb);
  // volatile normalization — compareSnapshots stamps its own real clock
  // (schema-snapshot.ts:330); the timestamp is noise, never contract.
  diff.generatedAt = "NORMALIZED";
  const patch = buildSqlPatchFromMetaDiff(snap, diff);
  return { patch };
}

const base = { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" } as const;

/** The census of creation-plane DDL scenarios — the declaration families
 *  as they land in real SQL. */
export const SCENARIOS: { id: string; input: DdlScenarioInput }[] = [
  {
    id: "create/plain-columns-type-inventory",
    input: {
      decls: [{
        table_name: "ddl_types",
        columns: [
          base,
          { property_key: "label", sql_name: "label", pg_type: "text" },
          { property_key: "count", sql_name: "count", pg_type: "int8" },
          { property_key: "code", sql_name: "code", pg_type: "varchar", length: 100 },
          { property_key: "amount", sql_name: "amount", pg_type: "numeric", precision: 10, scale: 2 },
          { property_key: "happenedAt", sql_name: "happened_at", pg_type: "timestamptz" },
          { property_key: "active", sql_name: "active", pg_type: "boolean" },
          { property_key: "notes", sql_name: "notes", pg_type: "text", nullable: true },
        ],
      }],
    },
  },
  {
    id: "create/defaults-family",
    input: {
      decls: [{
        table_name: "ddl_defaults",
        columns: [
          base,
          { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", auditable: "CREATED_AT" },
          { property_key: "createdBy", sql_name: "created_by", pg_type: "text", auditable: "CREATED_BY" },
          { property_key: "version", sql_name: "version", pg_type: "int8", auditable: "VERSION" },
          { property_key: "status", sql_name: "status", pg_type: "text", default_sql: "'draft'" },
        ],
      }],
    },
  },
  {
    id: "create/unique-singles-and-groups",
    input: {
      decls: [{
        table_name: "ddl_unique",
        unique_indexes: [{ name: "ddl_unique_pair_uq" }],
        columns: [
          base,
          { property_key: "email", sql_name: "email", pg_type: "text", unique: true },
          { property_key: "tenant", sql_name: "tenant", pg_type: "text", unique_group: { name: "ddl_unique_pair_uq", order: 1 } },
          { property_key: "code", sql_name: "code", pg_type: "text", unique_group: { name: "ddl_unique_pair_uq", order: 2 } },
        ],
      }],
    },
  },
  {
    id: "create/indexes-class-and-column",
    input: {
      decls: [{
        table_name: "ddl_indexed",
        index_specs: [{ name: "ddl_indexed_active_idx", columns: [{ name: "email" }], where: "active IS TRUE" }],
        columns: [
          base,
          { property_key: "email", sql_name: "email", pg_type: "text", index: true },
          { property_key: "active", sql_name: "active", pg_type: "boolean" },
        ],
      }],
    },
  },
  {
    id: "create/partition-retention-partman",
    input: {
      decls: [{
        table_name: "ddl_part",
        columns: [
          base,
          { property_key: "createdAt", sql_name: "created_at", pg_type: "timestamptz", partition: true, retention: "90 days" },
        ],
      }],
    },
  },
  {
    id: "create/audit-trail-artifact",
    input: {
      decls: [{
        table_name: "ddl_audit",
        audit_trail: true,
        columns: [
          base,
          { property_key: "payload", sql_name: "payload", pg_type: "text" },
        ],
      }],
    },
  },
  {
    id: "create/foreign-keys-inline",
    input: {
      // the target entity rides the same patch — production emits every
      // entity in one patch, and PostgreSQL validates FK references at
      // creation time (W7.1 live probe evidence).
      decls: [
        {
          table_name: "ddl_target",
          columns: [base],
        },
        {
          table_name: "ddl_fk",
          columns: [
            base,
            { property_key: "targetUuid", sql_name: "target_uuid", pg_type: "uuid", foreign_key: "ddl_target" },
          ],
        },
      ],
    },
  },
  {
    id: "create/field-secured-pii-extension",
    input: {
      decls: [{
        table_name: "ddl_pii",
        columns: [
          base,
          { property_key: "secretNote", sql_name: "secret_note", pg_type: "text", field_secured: true, personal_data: true },
        ],
      }],
    },
  },
];
