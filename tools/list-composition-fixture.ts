/**
 * list-composition-fixture — the ONE shared scenario-execution path for
 * entity list-composition behavioral outcomes (the service-layer contract:
 * wire query in, `{rows,page,page_size,total}` or error out). Used by BOTH
 * the golden extractor (tools/extract-entity-list-composition.ts) and the
 * TS reference testee — same calibration doctrine as read-fixture.
 *
 * The measured unit is the REAL `makeEntityService` composition, never the
 * repository: pagination coercion, sort resolution + rejection, search
 * scoping (fail-closed), filter translation, deleted_records coercion,
 * the out-of-range probe and the response shaping are all service-layer
 * behavior the executor knows nothing about.
 *
 * Scenario shape mirrors read-path:
 *   { arrange: { sql: string[] },   // verbatim state setup
 *     op: { kind: "list", query: ListQueryDesc } }
 * The query travels as the plain wire descriptor the router would hand the
 * service after bracket-query parsing — string pagination params included,
 * because that is what the wire carries.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import type pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  AuditableField,
  DeletableField,
  AuditableFieldType,
  DeletableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import type { EntityMeta } from "../../primebrick-v3-core/src/entity-meta.ts";
import {
  readConnectionString,
  makePool as makeReadPool,
  describeValue,
} from "./read-fixture.ts";

export const LIST_SCHEMA = "fabric_spec_list";
export const LIST_ACTOR = "fixture-actor";

// ── fixture entity — canonical shape (audit columns + soft delete), mirroring
// the read fixture: composition is measured on the canonical entity family,
// never on a reduced toy. ─────────────────────────────────────────────────
@Entity("list_items")
export class ListItemEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 255 })
  name!: string;
  @Column({ pgType: "text", nullable: true })
  description?: string;
  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  active!: boolean;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

// ── authored meta fragment — what a brick author writes (UX concerns only):
// domain columns with label keys/order/searchable flags. Infrastructure
// columns are NOT declared here — mirroring brick reality, the service
// composition reads whatever the authored meta carries. searchable defaults
// true unless opted out (active:false below pins the opt-out semantics). ──
export const LIST_ITEM_META: EntityMeta = {
  entity: "list_item",
  translation_key: "list_item",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "fixture.entities.list_item.fields.name", type: "text", order: 10 },
    { key: "description", label_key: "fixture.entities.list_item.fields.description", type: "text", order: 20, nullable: true },
    { key: "active", label_key: "fixture.entities.list_item.fields.active", type: "boolean", order: 30, searchable: false },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
} as EntityMeta;

// ── serializable wire descriptor — the list query exactly as the router
// passes it post bracket-parsing: pagination params are STRINGS on the wire,
// filters the parsed array shape, search_in any of its three wire forms. ──
export interface ListQueryDesc {
  page?: unknown;
  page_size?: unknown;
  sort_key?: string;
  sort_dir?: string;
  search?: string;
  search_in?: unknown;
  filters?: { field: string; op: string; value: unknown; operand?: string }[];
  deleted_records?: unknown;
}
export interface ListScenario {
  arrange?: {
    sql: string[];
    /** Post-scenario cleanup for arrange statements that write OUTSIDE the
     *  fixture schema (e.g. `public.service_registry` rows — the schema drop
     *  cannot reach them). Executed in the executor's `finally` — cleanup is
     *  guaranteed even when the op throws. Mirror-honored: the python testee
     *  executes the same block, same position, same semantics. */
    teardown_sql?: string[];
  };
  op: { kind: "list"; query: ListQueryDesc };
}

export { readConnectionString };
export function makePool(): pg.Pool {
  return makeReadPool();
}

export async function resetListSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${LIST_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${LIST_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${LIST_SCHEMA}".list_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      description text,
      active      boolean NOT NULL DEFAULT true,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      deleted_at  timestamptz,
      deleted_by  text
    );
    CREATE UNIQUE INDEX list_items_uuid_idx ON "${LIST_SCHEMA}".list_items (uuid);
  `);
}

export async function executeListScenario(pool: pg.Pool, scenario: ListScenario): Promise<Record<string, unknown>> {
  await resetListSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", LIST_SCHEMA));
  }
  const dal = new Dal({
    connectionString: readConnectionString(),
    schemas: [LIST_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-list",
  });
  try {
    // The gateway path — exactly how bricks obtain their service: the Dal
    // injects its own Repository (search_path-carried schema resolution).
    const service = dal.entityService({
      entity: ListItemEntity as never,
      actor: () => LIST_ACTOR,
      list: { meta: LIST_ITEM_META },
    } as never);
    const result = await service.list(scenario.op.query as never);
    // RAW outcome — never masked here: positional volatile masking is
    // runner-side (and extractor-side for golden capture) per the testee
    // protocol; a testee that masks is a masking-drift channel.
    return { kind: "returned", result: describeValue(result) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
  } finally {
    await dal.close();
    for (const stmt of scenario.arrange?.teardown_sql ?? []) {
      await pool.query(stmt.replaceAll("__SCHEMA__", LIST_SCHEMA));
    }
    await pool.query(`DROP SCHEMA IF EXISTS "${LIST_SCHEMA}" CASCADE`);
  }
}
