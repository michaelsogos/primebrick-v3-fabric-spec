/**
 * write-fixture — the ONE shared scenario-execution path for write-path
 * behavioral outcomes. Used by BOTH the golden extractor
 * (tools/extract-write-path.ts) and the TS reference testee
 * (harness/testees/ts/write-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * Scenario shape (input is complete per case, golden-format §6.7 analogue):
 *   { arrange: { sql: string[] },            // verbatim state setup
 *     op: { kind, payload, actor, matchBy? } // the ONE measured write
 *   }
 * Outcome projection: { kind, result|error, tables } — entity rows + audit
 * rows ordered deterministically, bigints as tagged descriptors, volatile
 * uuids/timestamps positional-masked runner-side AND extraction-side by the
 * SAME maskWriteVolatileDeep below (identical rule, shared module).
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
  DeletableField,
  AuditableFieldType,
  DeletableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { readFileSync } from "node:fs";

export const WRITE_SCHEMA = "fabric_spec_write";
export const WRITE_ACTOR = "fixture-actor";

// ── fixture entity — mirror of the canonical shape (EntityBase uuid-PK +
// audit columns + soft delete + audit trail opt-in), fixture-owned schema ──
@Entity("write_items")
@AuditTrail()
export class WriteItemEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  name!: string;

  @Unique()
  @Column({ pgType: "text", nullable: true })
  email?: string;

  @Column({ pgType: "text", nullable: true })
  description?: string;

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

export interface WriteOp {
  kind: "add" | "update" | "delete" | "restore";
  payload: Record<string, unknown>;
  actor: string;
  matchBy?: string;
}
export interface WriteScenario {
  arrange?: { sql: string[] };
  op: WriteOp;
}

// ── env: same DATABASE_URL doctrine as migrations (§6.7 invariant 1) ───────
export function writeConnectionString(): string {
  const envText = readFileSync("../primebrick-dal-v3/.env", "utf8");
  const m = envText.match(/DATABASE_URL\s*=\s*(\S+)/);
  if (!m) throw new Error("DATABASE_URL missing in primebrick-dal-v3/.env — fixture env undocumented");
  return m[1]!.trim().replace(/^["']|["']$/g, "");
}

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: writeConnectionString(), max: 2 });
}

export async function resetWriteSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${WRITE_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${WRITE_SCHEMA}"`);
  // pg_raise — the conflict-CTE raise channel, mirrors platform init
  await pool.query(`
    CREATE OR REPLACE FUNCTION "${WRITE_SCHEMA}".pg_raise(p_code text, p_message text, p_detail text DEFAULT NULL)
    RETURNS void LANGUAGE plpgsql AS $func$
    BEGIN
      RAISE EXCEPTION '%', p_message USING ERRCODE = p_code, DETAIL = p_detail;
    END;
    $func$;
  `);
  await pool.query(`
    CREATE TABLE "${WRITE_SCHEMA}".write_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      email       text,
      description text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      deleted_at  timestamptz,
      deleted_by  text
    );
    CREATE UNIQUE INDEX write_items_uuid_idx ON "${WRITE_SCHEMA}".write_items (uuid);
    CREATE UNIQUE INDEX write_items_email_idx ON "${WRITE_SCHEMA}".write_items (email);
  `);
  await pool.query(`
    CREATE TABLE "${WRITE_SCHEMA}".write_items_audit (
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
 *  fixed sleep. */
async function settleAudit(pool: pg.Pool): Promise<void> {
  let last = -1, stable = 0;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const res = await pool.query(`SELECT count(*)::int AS n FROM "${WRITE_SCHEMA}".write_items_audit`);
    const n = res.rows[0].n as number;
    if (n === last) { stable += 1; if (stable >= 4) return; }
    else { stable = 0; last = n; }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("audit rows did not settle within 5s — fire-and-forget capture is non-deterministic");
}

// ── tagged descriptor serialization (registry of sql-fixture) ─────────────
export function describeValue(x: unknown): unknown {
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (x instanceof Date) return { k: "instant", v: x.toISOString() };
  if (x === null || x === undefined) return null;
  if (Array.isArray(x)) return x.map(describeValue);
  if (typeof x === "object") {
    const o: Record<string, unknown> = {};
    for (const key of Object.keys(x as object)) o[key] = describeValue((x as never)[key]);
    return o;
  }
  return x;
}

/** positional volatile masking — uuid/iso-timestamp strings are random per
 *  run but their POSITIONS in the deterministic outcome are stable: first
 *  distinct value seen → `<uuid-1>` / `<ts-1>`, consistently per case. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
// embedded variants — event subjects carry the row uuid INSIDE a larger
// string (`events.spec.write_item.<uuid>`); whole-string matching alone
// leaks volatile values whenever the wire embeds them. Same positional
// rule, applied to every occurrence within the string, left to right.
const UUID_RE_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TS_RE_G = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g;

export function maskWriteVolatileDeep(value: unknown): unknown {
  const uuids = new Map<string, string>();
  const tss = new Map<string, string>();
  // instance_id (arch-dynamic-port-fabric S1) is volatile BY DESIGN — random
  // boot suffix on host, container id in docker — and constant within one
  // scenario execution (cached per process by the reference). Key-driven
  // single-token masking, never positional: two distinct values in one case
  // would be a fabric defect the golden MUST condemn, not mask away.
  const maskString = (v: string): string =>
    v
      .replace(UUID_RE_G, (m) => {
        const key = m.toLowerCase();
        if (!uuids.has(key)) uuids.set(key, `<uuid-${uuids.size + 1}>`);
        return uuids.get(key)!;
      })
      .replace(TS_RE_G, (m) => {
        if (!tss.has(m)) tss.set(m, `<ts-${tss.size + 1}>`);
        return tss.get(m)!;
      });
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      // no /g .test() here — global regexes are stateful in JS (lastIndex);
      // maskString is a no-op when nothing matches, walk it unconditionally.
      return maskString(v);
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as object))
        o[k] = k === "instance_id" && typeof x === "string" && x.length > 0 ? "<instance-id>" : walk(x);
      return o;
    }
    return v;
  };
  return walk(value);
}

async function projectTables(pool: pg.Pool): Promise<unknown> {
  const items = await pool.query(
    `SELECT id, uuid, name, email, description, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by
       FROM "${WRITE_SCHEMA}".write_items ORDER BY id`,
  );
  const audit = await pool.query(
    `SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta
       FROM "${WRITE_SCHEMA}".write_items_audit ORDER BY changed_at, entity_id, version`,
  );
  const proj = (rows: unknown[]) =>
    (rows as Record<string, unknown>[]).map((r) => {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(r)) o[k] = describeValue(r[k]);
      return o;
    });
  return { write_items: proj(items.rows), write_items_audit: proj(audit.rows) };
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

/** Execute one complete scenario against the real Repository on live PG.
 *  Returns the RAW captured outcome (unmasked — masking is the shared
 *  post-processing step applied by extractor AND runner). */
export async function executeWriteScenario(pool: pg.Pool, scenario: WriteScenario): Promise<Record<string, unknown>> {
  await resetWriteSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", WRITE_SCHEMA));
  }
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [WRITE_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-write",
  });
  const op = scenario.op;
  try {
    let result: unknown;
    const opts: Record<string, unknown> = { actor: op.actor };
    if (op.matchBy) opts.matchBy = op.matchBy;
    if (op.kind === "add") result = await dal.add(WriteItemEntity, op.payload as never, opts as never);
    else if (op.kind === "update") result = await dal.update(WriteItemEntity, op.payload as never, opts as never);
    else if (op.kind === "delete") result = await dal.delete(WriteItemEntity, op.payload as never, opts as never);
    else if (op.kind === "restore") result = await dal.restore(WriteItemEntity, op.payload as never, opts as never);
    else throw new Error(`unknown op kind ${op.kind}`);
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
    await pool.query(`DROP SCHEMA IF EXISTS "${WRITE_SCHEMA}" CASCADE`);
  }
}
