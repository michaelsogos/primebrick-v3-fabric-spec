/**
 * extract-sql — M2.2: golden capture of the SQL the DAL generates, per
 * operation, through the REAL repository write/read path.
 *
 * Method: a recording Queryable (repository.ts:86 — structural type) replaces
 * the pg pool; the Repository is constructed through the exported REPO_INTERNAL
 * token (repository.ts:95). Every (text, params) pair the real code emits is
 * captured in order. The fake is pool-bound by construction (no `release`
 * method) so lazy mini-transactions, SET LOCAL statement_timeout and the
 * TEMP TABLE bulk strategy are all exercised exactly as in production.
 *
 * Determinism: audit timestamps and uuid generation are server-side
 * (now()/uuidv7() inside the SQL text — verified in source); caller inputs
 * are fixed fixtures. The ONE volatile residue is the temp-table random
 * suffix (repository.ts:4211) — normalized to a stable placeholder per the
 * surface rule in spec/golden-format.md (mask, never byte-mute).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
// convergent imports through the SAME module instance the boilerplate resolves
// (dist — verified by probe: source imports create a dual-module registry split)
import { Repository, REPO_INTERNAL } from "../../primebrick-dal-v3/dist/repository/repository.js";
import { TestItemEntity } from "../../primebrick-us-v3/boilerplate/src/domain/entities/test_item_entity.ts";
import { Decimal } from "../../primebrick-v3-core/src/decimal.ts";
import { Vector } from "../../primebrick-dal-v3/dist/types/vector.js";

// ── tagged descriptor codec (same registry as type-mapping extraction) ─────
type Desc = { k: string; v?: unknown };
function describe(x: unknown): Desc {
  if (x === null || x === undefined) return { k: "null" };
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (typeof x === "number") return { k: "number", v: x };
  if (typeof x === "string") return { k: "string", v: x };
  if (typeof x === "boolean") return { k: "bool", v: x };
  if (x instanceof Decimal) return { k: "decimal", v: `${x.toString()}d` };
  if (x instanceof Date) return { k: "instant", v: x.toISOString() };
  if (x instanceof Vector) return { k: "vector", v: Array.from(x as Iterable<number>) };
  if (x instanceof Uint8Array) return { k: "bytea", v: Buffer.from(x).toString("base64") };
  if (Array.isArray(x)) return { k: "array", v: x.map(describe) };
  const o: Record<string, Desc> = {};
  for (const key of Object.keys(x as object)) o[key] = describe((x as never)[key]);
  return { k: "object", v: o };
}

// ── recording client ───────────────────────────────────────────────────────
interface Step { sql: string; params: unknown[] }

const FIXED_UUID = "018e4f2a-1234-7000-8000-000000000042"; // fixture uuid v7-shape
const fixtureRow = {
  uuid: FIXED_UUID,
  name: "fixture-item",
  note: null,
  enabled: true,
  created_at: new Date("2025-03-15T10:30:00.000Z"),
  created_by: "fixture-actor",
  updated_at: new Date("2025-03-15T10:30:00.000Z"),
  updated_by: "fixture-actor",
  version: 1n,
  deleted_at: null,
  deleted_by: null,
};

/**
 * Recording fake — not a SQL executor, a truthful success-shape responder.
 * The transcript is the extraction target; the canned responses exist only to
 * keep the real Repository on its happy path (no error-path second probes).
 * Discrimination is by statement content because conflict-reporting writes are
 * one WITH statement: INSERT/UPDATE ride CTEs, while the outermost command is
 * a SELECT over the write CTE.
 */
function makeRecorder(expectedBulkAffected = 1) {
  const transcript: Step[] = [];
  const query = async (text: string, params?: unknown[]) => {
    const sql = typeof text === "string" ? text : String(text);
    transcript.push({ sql, params: params ?? [] });

    const rows: Record<string, unknown>[] = [];
    let rowCount = 0;

    const isBulkTargetWrite =
      (/^\s*INSERT\s+INTO\s+"boilerplate"\."test_items"/i.test(sql) && /tmp_add_/i.test(sql)) ||
      (/^\s*UPDATE\s+"boilerplate"\."test_items"/i.test(sql) && /tmp_(update|delete)_/i.test(sql));
    const hasReturning = /\bRETURNING\b/i.test(sql);
    const isSuccessfulGuardProbe = /\bpublic\.pg_raise\b/i.test(sql) && !hasReturning;
    const returnsRow = /^\s*SELECT\b/i.test(sql) || hasReturning;

    if (isBulkTargetWrite) {
      rowCount = expectedBulkAffected;
    } else if (!isSuccessfulGuardProbe && returnsRow) {
      rows.push({ ...fixtureRow });
      rowCount = 1;
    }

    return {
      rows,
      rowCount,
      command: sql.split(/\s/)[0],
      oid: 0,
      fields: [],
    };
  };
  const client = {
    transcript,
    query,
    async connect() {
      return { query, release: () => {} };
    },
  };
  return client;
}

// ── normalization: temp-table random suffix → stable placeholder ───────────
function normalizeSql(sql: string): string {
  return sql.replace(/tmp_(add|update|delete|old)_([a-z0-9_]+?)_[0-9a-f]{16}\b/g, "tmp_$1_$2_XXXXXXXXXXXXXXXX");
}

// ── drive the operation matrix ─────────────────────────────────────────────
interface CaseOut { id: string; op: string; entity: string; transcript: { sql: string; params: Desc[] }[] }

async function runCase(
  id: string,
  op: string,
  fn: (repo: Repository) => Promise<unknown>,
  options: { expectedBulkAffected?: number } = {},
): Promise<CaseOut> {
  const rec = makeRecorder(options.expectedBulkAffected ?? 1);
  const repo = new Repository(rec as never, REPO_INTERNAL);
  try {
    await fn(repo);
  } catch (e) {
    // A mid-operation failure still yields the transcript up to the throw —
    // print it in the extraction defect: the transcript is the debugging evidence.
    const seen = rec.transcript.map((s, ix) => `${ix + 1}. ${s.sql.slice(0, 180).replace(/\s+/g, " ")}`).join("\n");
    throw new Error(`${id}: operation threw mid-transcript — ${String(e).slice(0, 200)}\n${seen}`);
  }
  return {
    id,
    op,
    entity: "test_item",
    transcript: rec.transcript.map((s) => ({
      sql: normalizeSql(s.sql),
      params: s.params.map(describe),
    })),
  };
}

const cases: CaseOut[] = [];
const ACTOR = { actor: "fixture-actor" };

cases.push(await runCase("add/plain", "add", (repo) =>
  repo.add(TestItemEntity, { name: "fixture-item", note: "a note", enabled: true }, ACTOR as never),
));
cases.push(await runCase("update/version-guard", "update", (repo) =>
  repo.update(TestItemEntity, { uuid: FIXED_UUID, name: "renamed", version: 1n }, ACTOR as never),
));
cases.push(await runCase("delete/soft-delete", "delete", (repo) =>
  repo.delete(TestItemEntity, { uuid: FIXED_UUID, version: 1n }, ACTOR as never),
));
cases.push(await runCase("find-by-uuid/plain", "findByUUID", (repo) =>
  repo.findByUUID(TestItemEntity, FIXED_UUID),
));
cases.push(await runCase("find-all/default-excluded-deleted", "findAll", (repo) =>
  repo.findAll(TestItemEntity, null),
));
cases.push(await runCase("add-many/temp-table-bulk", "addMany", (repo) =>
  repo.addMany(TestItemEntity, [
    { name: "bulk-a", note: null, enabled: true },
    { name: "bulk-b", note: "n2", enabled: false },
  ], ACTOR as never),
  { expectedBulkAffected: 2 },
));
cases.push(await runCase("update-many/temp-table-bulk", "updateMany", (repo) =>
  repo.updateMany(TestItemEntity, [
    { uuid: FIXED_UUID, version: 1n, name: "bulk-renamed-a" },
  ], ACTOR as never),
));
cases.push(await runCase("delete-many/temp-table-bulk", "deleteMany", (repo) =>
  repo.deleteMany(TestItemEntity, [{ uuid: FIXED_UUID, version: 1n }], ACTOR as never),
));

const out = {
  surface: "sql-generation",
  version: 1,
  generated_by: "extract-sql.ts — recording Queryable through the real Repository path (REPO_INTERNAL construction), boilerplate test_item entity",
  entity_shape: "uuid PK v7 (server-side uuidv7() default) + Auditable + Deletable, schema boilerplate",
  normalization: "temp-table random suffixes masked to XXXXXXXXXXXXXXXX — see spec/golden-format.md surface rule",
  cases,
};
mkdirSync(dirname("golden/sql/vectors.json"), { recursive: true });
writeFileSync("golden/sql/vectors.json", JSON.stringify(out, null, 2) + "\n");
const steps = cases.reduce((n, c) => n + c.transcript.length, 0);
console.log(`cases=${cases.length} steps=${steps}`);
