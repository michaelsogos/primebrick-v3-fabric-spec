/**
 * write-modes-fixture — the ONE shared scenario-execution path for the
 * write-modes-runtime behavioral surface. Used by BOTH the golden extractor
 * (tools/extract-write-modes-runtime.ts) and the TS reference testee
 * (harness/testees/ts/write-modes-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * The measured unit is the REAL Dal gateway AND — for the service-level
 * cases — the REAL `dal.entityService` composition, on live PG:
 *  - writeMode:"once" freeze enforcement lives in the repository update path
 *    (ValidationError, absolute — same-value resend and null-out included);
 *  - writeMode:"only" echo exclusion lives in the repository write path;
 *  - write-only never-read lives in the service-composed projection builder
 *    (entity-service.ts projectAllExceptSurrogateId) — the raw leaf read
 *    returning the column is the DESIGNED escape and is censused honestly;
 *  - the audit funnel keeps fact-of-change with an EMPTY object delta entry.
 *
 * Scenario shape mirrors write-path:
 *   { arrange: { sql: string[] },   // verbatim state setup
 *     op: { kind, payload?, actor?, matchBy?, uuid? } }
 * Outcome projection: { kind, result|error, tables } — entity rows + audit
 * rows ordered deterministically, bigints as tagged descriptors, volatile
 * uuids/timestamps positional-masked runner-side AND extraction-side by the
 * SAME shared maskWriteVolatileDeep (imported from write-fixture — never
 * duplicated).
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  AuditTrail,
  AuditableField,
  AuditableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import {
  writeConnectionString,
  describeValue,
  maskWriteVolatileDeep,
} from "./write-fixture.ts";

export const WM_SCHEMA = "fabric_spec_wm";
export const WM_ACTOR = "fixture-actor";

// ── fixture entity — EntityBase uuid-PK + audit columns + audit trail,
//    plus the two writeMode facts under measurement: `codice` write-once
//    (varchar nullable — nullable so the null-to-value first-set lifecycle
//    is expressible) and `secret_note` write-only (text nullable). ────────
@Entity("write_mode_items")
@AuditTrail()
export class WriteModeItemEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  name!: string;

  @Column({ pgType: "varchar", length: 255, nullable: true, writeMode: "once" })
  codice?: string;

  @Column({ pgType: "text", nullable: true, writeMode: "only" })
  secret_note?: string;

  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;

  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;

  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;

  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;

  @AuditableField(AuditableFieldType.VERSION)
  version!: number;
}

/** minimal served meta — exactly the shape the service composition consumes
 *  for list/get. The write-only exclusion is driven by the CLASS meta
 *  (getEntityPersistenceMeta), never by this served descriptor. */
export const WM_ITEM_META = {
  entity: "write_mode_item",
  translation_key: "write_mode_item",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "fixture.entities.write_mode_item.fields.name", type: "text", order: 10 },
    { key: "codice", label_key: "fixture.entities.write_mode_item.fields.codice", type: "text", order: 20, nullable: true },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [25] },
};

export interface WriteModeScenario {
  arrange?: { sql: string[] };
  op: {
    kind: "add" | "update" | "find-by-uuid" | "svc-list" | "svc-get";
    payload?: Record<string, unknown>;
    actor?: string;
    matchBy?: string;
    uuid?: string;
  };
}

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: writeConnectionString(), max: 2 });
}

export async function resetWriteModeSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${WM_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${WM_SCHEMA}"`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION "${WM_SCHEMA}".pg_raise(p_code text, p_message text, p_detail text DEFAULT NULL)
    RETURNS void LANGUAGE plpgsql AS $func$
    BEGIN
      RAISE EXCEPTION '%', p_message USING ERRCODE = p_code, DETAIL = p_detail;
    END;
    $func$;
  `);
  await pool.query(`
    CREATE TABLE "${WM_SCHEMA}".write_mode_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      codice      varchar(255),
      secret_note text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX write_mode_items_uuid_idx ON "${WM_SCHEMA}".write_mode_items (uuid);
  `);
  await pool.query(`
    CREATE TABLE "${WM_SCHEMA}".write_mode_items_audit (
      uuid        uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      entity_id   bigint NOT NULL,
      entity_uuid uuid NOT NULL,
      action      text NOT NULL,
      changed_at  timestamptz NOT NULL DEFAULT now(),
      changed_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      delta       jsonb,
      changed_by_name text
    );
  `);
}

/** fire-and-forget audit: poll until the audit row count is stable across
 *  consecutive probes — deterministic capture of an async landing, never a
 *  fixed sleep. Same rule as the write-path fixture, write_mode_items_audit
 *  table. */
async function settleAudit(pool: pg.Pool): Promise<void> {
  let last = -1, stable = 0;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const res = await pool.query(`SELECT count(*)::int AS n FROM "${WM_SCHEMA}".write_mode_items_audit`);
    const n = res.rows[0].n as number;
    if (n === last) { stable += 1; if (stable >= 4) return; }
    else { stable = 0; last = n; }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("audit rows did not settle within 5s — fire-and-forget capture is non-deterministic");
}

async function projectTables(pool: pg.Pool): Promise<unknown> {
  const items = await pool.query(
    `SELECT id, uuid, name, codice, secret_note, created_at, created_by, updated_at, updated_by, version
       FROM "${WM_SCHEMA}".write_mode_items ORDER BY id`,
  );
  const audit = await pool.query(
    `SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta
       FROM "${WM_SCHEMA}".write_mode_items_audit ORDER BY changed_at, entity_id, version`,
  );
  const proj = (rows: unknown[]) =>
    (rows as Record<string, unknown>[]).map((r) => {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(r)) o[k] = describeValue(r[k]);
      return o;
    });
  return { write_mode_items: proj(items.rows), write_mode_items_audit: proj(audit.rows) };
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  if (Array.isArray(row)) return row.map(projectRow);
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

/** Execute one complete scenario against the real Dal/entityService on live
 *  PG. Returns the RAW captured outcome (unmasked — masking is the shared
 *  post-processing step applied by extractor AND runner). */
export async function executeWriteModeScenario(pool: pg.Pool, scenario: WriteModeScenario): Promise<Record<string, unknown>> {
  await resetWriteModeSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", WM_SCHEMA));
  }
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [WM_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-write-modes",
  });
  const op = scenario.op;
  try {
    let result: unknown;
    const actor = op.actor ?? WM_ACTOR;
    if (op.kind === "add") {
      result = await dal.add(WriteModeItemEntity, op.payload as never, { actor } as never);
    } else if (op.kind === "update") {
      const opts: Record<string, unknown> = { actor };
      if (op.matchBy) opts.matchBy = op.matchBy;
      result = await dal.update(WriteModeItemEntity, op.payload as never, opts as never);
    } else if (op.kind === "find-by-uuid") {
      // the LEAF level — raw repository read through the gateway. The
      // write-only column IS returned here by design (documented escape):
      // censused honestly, never hidden.
      result = await dal.findByUUID(WriteModeItemEntity, op.uuid as never);
    } else if (op.kind === "svc-list" || op.kind === "svc-get") {
      // the COMPOSED level — exactly how bricks obtain their service.
      const service = dal.entityService({
        entity: WriteModeItemEntity as never,
        actor: () => actor,
        list: { meta: WM_ITEM_META },
      } as never);
      result = op.kind === "svc-list"
        ? await (service as never as { list: (q: unknown) => Promise<unknown> }).list({})
        : await (service as never as { get: (u: string) => Promise<unknown> }).get(op.uuid!);
    } else throw new Error(`unknown op kind ${op.kind}`);
    await settleAudit(pool);
    return { kind: "returned", result: projectRow(result), tables: await projectTables(pool) };
  } catch (err) {
    const e = err as Error & { code?: string };
    await settleAudit(pool).catch(() => undefined);
    return {
      kind: "thrown",
      error: `${e.name}: ${e.message}`,
      error_code: e.code ?? null,
      tables: await projectTables(pool),
    };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${WM_SCHEMA}" CASCADE`);
  }
}

export { describeValue, maskWriteVolatileDeep };
