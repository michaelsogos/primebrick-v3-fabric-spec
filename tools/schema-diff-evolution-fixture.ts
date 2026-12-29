/**
 * schema-diff-evolution-fixture — the ONE shared scenario-execution path
 * for the schema-diff EVOLUTION surface (residual root 17): extractor and
 * reference testee both consume it — divergence condemned by construction.
 *
 * The contract measured: given language-neutral entity DECLARATIONS (the
 * same wire vocabulary as schema-ddl-generation) AND a synthetic DATABASE
 * SNAPSHOT document (schema-types.ts wire shape — pg_catalog-flavored JSON,
 * never a live database), emit the exact diff outcome AND patch bytes the
 * real pipeline produces: materializeEntityClass → buildEntitySnapshot →
 * compareSnapshots(snapshot, syntheticDb) → buildSqlPatchFromMetaDiff.
 * Pure function: no DB, no services. The volatile generatedAt stamp is
 * normalized to a constant: the clock is noise, never contract.
 *
 * Why synthetic database documents are the honest contract shape (W7.2
 * deferral verbatim: "contro db-snapshot sintetico — non runtime-entity ma
 * completion del piano DDL"): the diff pipeline consumes pg_catalog
 * introspection as JSON data; the catalog itself is upstream of the
 * contract boundary. What must be byte-exact across languages is the
 * JUDGMENT the pipeline makes over equal inputs — renames, mismatches,
 * section placement — never the introspection transport.
 */
import {
  materializeEntityClass,
  type EntityDeclDoc,
} from "./entity-meta-derivation-fixture.ts";
import { buildEntitySnapshot } from "../../primebrick-dal-v3/src/schema-diff/build-entity-snapshot.ts";
import { compareSnapshots } from "../../primebrick-dal-v3/src/schema-diff/schema-snapshot.ts";
import { buildSqlPatchFromMetaDiff } from "../../primebrick-dal-v3/src/schema-diff/emit-sql-patch.ts";

export interface EvolutionScenarioInput {
  decls: EntityDeclDoc[];
  /** Synthetic database snapshot — schema-types.ts wire shape, camelCase
   *  keys exactly as the TS types declare (the introspection JSON is data,
   *  never re-cased). */
  database: Record<string, unknown>;
}

/** Evolution through the real pipeline — diff + patch dual observables. */
export function evolvePatchFromScenario(input: EvolutionScenarioInput): unknown {
  const classes = input.decls.map((d) => materializeEntityClass(d));
  const annotations = { classes: new Map() };
  const snap = buildEntitySnapshot(classes as never, { annotations: annotations as never }, "2026-01-01T00:00:00.000Z");
  const dbSnap = {
    version: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    source: "database",
    capturesDefaults: true,
    ...input.database,
  } as never;
  const diff = compareSnapshots(snap, dbSnap);
  // volatile normalization — compareSnapshots stamps its own real clock
  // (schema-snapshot.ts:330); the timestamp is noise, never contract.
  diff.generatedAt = "NORMALIZED";
  const patch = buildSqlPatchFromMetaDiff(snap, diff);
  return { diff, patch };
}

// ── synthetic database column helpers — pg_catalog-flavored wire meta ──

type DbCol = Record<string, unknown>;

function dbUuidKey(ordinal: number): DbCol {
  return {
    name: "uuid", ordinalPosition: ordinal, dataType: "uuid", typname: "uuid",
    formatType: "uuid", isNullable: false, isPrimaryKey: true, defaultSql: "uuidv7()",
  };
}
function dbText(name: string, ordinal: number, extra: Partial<DbCol> = {}): DbCol {
  return {
    name, ordinalPosition: ordinal, dataType: "text", typname: "text",
    formatType: "text", isNullable: true, ...extra,
  };
}
function dbTable(schema: string, name: string, columns: DbCol[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  const cols: Record<string, unknown> = {};
  for (const c of columns) cols[c.name as string] = c;
  return { schema, name, columns: cols, indexes: [], foreignKeys: [], ...extra };
}
function tableKey(schema: string, name: string): string {
  return `${schema}.${name}`;
}

const base = { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid" } as const;

/** The census of evolution-plane scenarios — the diff judgment families
 *  as they land in real migration patches. */
export const SCENARIOS: { id: string; input: EvolutionScenarioInput }[] = [
  {
    // db lags the entity by one column → ALTER ADD in the SAFE section
    id: "evolve/add-column-clean",
    input: {
      decls: [{
        table_name: "evo_add",
        schema: "public",
        columns: [
          base,
          { property_key: "label", sql_name: "label", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_add")]: dbTable("public", "evo_add", [dbUuidKey(1)]),
        },
      },
    },
  },
  {
    // db carries a column the entity no longer declares → warning, never
    // destructive DDL
    id: "evolve/db-only-column-warning",
    input: {
      decls: [{
        table_name: "evo_drop",
        schema: "public",
        columns: [base],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_drop")]: dbTable("public", "evo_drop", [
            dbUuidKey(1),
            dbText("legacy_notes", 2),
          ]),
        },
      },
    },
  },
  {
    // strictest tier: same ordinal, compatible type → unambiguous rename,
    // review-section SQL
    id: "evolve/rename-tier0-same-ordinal",
    input: {
      decls: [{
        table_name: "evo_ren0",
        schema: "public",
        columns: [
          base,
          { property_key: "displayName", sql_name: "display_name", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_ren0")]: dbTable("public", "evo_ren0", [
            dbUuidKey(1),
            dbText("title", 2, { isNullable: true }),
          ]),
        },
      },
    },
  },
  {
    // ordinal delta 1 → tier 1
    id: "evolve/rename-tier1-adjacent-ordinal",
    input: {
      decls: [{
        table_name: "evo_ren1",
        schema: "public",
        columns: [
          base,
          { property_key: "displayName", sql_name: "display_name", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_ren1")]: dbTable("public", "evo_ren1", [
            dbUuidKey(1),
            // physical attnum 3: a column dropped long ago left the ordinal
            // hole — attnum never renumbers. delta |2-3| = 1 → tier 1
            dbText("title", 3, { isNullable: true }),
          ]),
        },
      },
    },
  },
  {
    id: "evolve/rename-tier2-delta-2",
    input: {
      decls: [{
        table_name: "evo_ren2",
        schema: "public",
        columns: [
          base,
          { property_key: "displayName", sql_name: "display_name", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_ren2")]: dbTable("public", "evo_ren2", [
            dbUuidKey(1),
            // two dropped columns left attnum 4 — delta |2-4| = 2 → tier 2
            dbText("title", 4, { isNullable: true }),
          ]),
        },
      },
    },
  },
  {
    id: "evolve/rename-ambiguous-requires-user",
    input: {
      decls: [{
        table_name: "evo_amb",
        schema: "public",
        columns: [
          base,
          { property_key: "displayName", sql_name: "display_name", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_amb")]: dbTable("public", "evo_amb", [
            dbUuidKey(1),
            // legacy snapshot WITHOUT ordinal metadata: both orphans are
            // tier-5 compatible partners of the same entity column — the
            // competition cannot resolve, the human gate MUST fire
            { name: "title", dataType: "text", typname: "text", formatType: "text", isNullable: true },
            { name: "caption", dataType: "text", typname: "text", formatType: "text", isNullable: true },
          ]),
        },
      },
    },
  },
  {
    id: "evolve/rename-tier5-ordinal-unavailable",
    input: {
      decls: [{
        table_name: "evo_ren5",
        schema: "public",
        columns: [
          base,
          { property_key: "displayName", sql_name: "display_name", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_ren5")]: dbTable("public", "evo_ren5", [
            dbUuidKey(1),
            // no ordinalPosition — legacy introspection shape
            { name: "title", dataType: "text", typname: "text", formatType: "text", isNullable: true },
          ]),
        },
      },
    },
  },
  {
    // same column name, diverging physical type → typeMismatch + ALTER TYPE
    // in the review section
    id: "evolve/type-mismatch-review",
    input: {
      decls: [{
        table_name: "evo_type",
        schema: "public",
        columns: [
          base,
          { property_key: "count", sql_name: "count", pg_type: "int8", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_type")]: dbTable("public", "evo_type", [
            dbUuidKey(1),
            {
              name: "count", ordinalPosition: 2, dataType: "integer", typname: "int4",
              formatType: "integer", isNullable: true,
            },
          ]),
        },
      },
    },
  },
  {
    // nullability + default divergences on shared columns
    id: "evolve/nullability-default-mismatch",
    input: {
      decls: [{
        table_name: "evo_null",
        schema: "public",
        columns: [
          base,
          { property_key: "status", sql_name: "status", pg_type: "text", default_sql: "'draft'" },
          { property_key: "notes", sql_name: "notes", pg_type: "text" },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_null")]: dbTable("public", "evo_null", [
            dbUuidKey(1),
            // db: nullable, no default — entity: not-null (implicit), 'draft'
            dbText("status", 2, { isNullable: true }),
            // db: nullable — entity: not nullable
            dbText("notes", 3, { isNullable: true }),
          ]),
        },
      },
    },
  },
  {
    // index evolution: new index entity-side on existing table → CONCURRENTLY
    // in the no-transaction segment; constraint-backed equivalent index in db
    // must NOT trigger a duplicate create
    id: "evolve/index-evolution-concurrently-and-equivalence",
    input: {
      decls: [{
        table_name: "evo_idx",
        schema: "public",
        index_specs: [{ name: "evo_idx_active_idx", columns: [{ name: "active" }] }],
        columns: [
          base,
          { property_key: "email", sql_name: "email", pg_type: "text", unique: true },
          { property_key: "active", sql_name: "active", pg_type: "boolean" },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_idx")]: dbTable("public", "evo_idx", [
            dbUuidKey(1),
            { name: "email", ordinalPosition: 2, dataType: "text", typname: "text", formatType: "text", isNullable: false },
            { name: "active", ordinalPosition: 3, dataType: "boolean", typname: "bool", formatType: "boolean", isNullable: false },
          ], {
            indexes: [
              // the unique constraint backing the email column — different
              // catalog name than the entity emission would choose, same
              // semantics: equivalence must suppress a duplicate CREATE
              {
                name: "evo_idx_email_key", columns: ["email"], using: "btree",
                isUnique: true, isConstraint: true,
              },
            ],
          }),
        },
      },
    },
  },
  {
    // FK added on an existing table → review section (never silent)
    id: "evolve/fk-added-existing-table-review",
    input: {
      decls: [
        { table_name: "evo_fk_target",
        schema: "public", columns: [base] },
        {
          table_name: "evo_fk",
        schema: "public",
          columns: [
            base,
            { property_key: "targetUuid", sql_name: "target_uuid", pg_type: "uuid", foreign_key: "evo_fk_target", nullable: true },
          ],
        },
      ],
      database: {
        tables: {
          // target table already exists identical; the fk table exists but
          // WITHOUT the target_uuid column and without the constraint —
          // column add is safe, constraint add is review-gated
          [tableKey("public", "evo_fk_target")]: dbTable("public", "evo_fk_target", [dbUuidKey(1)]),
          [tableKey("public", "evo_fk")]: dbTable("public", "evo_fk", [
            dbUuidKey(1),
            { name: "target_uuid", ordinalPosition: 2, dataType: "uuid", typname: "uuid", formatType: "uuid", isNullable: true },
          ]),
        },
      },
    },
  },
  {
    // entity-only new table (CREATE in safe) + database-only legacy table
    // (warning, never dropped)
    id: "evolve/new-table-and-db-only-table",
    input: {
      decls: [{
        table_name: "evo_brand_new",
        schema: "public",
        columns: [
          base,
          { property_key: "payload", sql_name: "payload", pg_type: "text", nullable: true },
        ],
      }],
      database: {
        tables: {
          [tableKey("public", "evo_legacy")]: dbTable("public", "evo_legacy", [
            dbUuidKey(1),
            dbText("ancient", 2),
          ]),
        },
      },
    },
  },
];
