/**
 * sql-fixture — the ONE shared invocation path for SQL generation capture.
 * Used by BOTH the golden extractor (tools/extract-sql.ts) and the TS
 * reference testee (harness/testees/ts/sql-testee.ts): if the two paths
 * diverge, calibration fails — drift is condemned by construction.
 *
 * Native-language ports never read this file: they reimplement the
 * recording-client contract documented in harness/testee-protocol.md.
 */
import { Repository, REPO_INTERNAL } from "../../primebrick-dal-v3/dist/repository/repository.js";
import { TestItemEntity } from "../../primebrick-us-v3/boilerplate/src/domain/entities/test_item_entity.ts";
import { Decimal } from "../../primebrick-v3-core/src/decimal.ts";
import { Vector } from "../../primebrick-dal-v3/dist/types/vector.js";

// ── tagged descriptor codec (same registry as type-mapping extraction) ─────
export type Desc = { k: string; v?: unknown };
export function describe(x: unknown): Desc {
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

export function materialize(d: Desc): unknown {
  switch (d.k) {
    case "null": return null;
    case "bigint": return BigInt(d.v as string);
    case "number": return d.v as number;
    case "string": return d.v as string;
    case "bool": return d.v as boolean;
    case "decimal": return new Decimal((d.v as string).replace(/d$/, ""));
    case "instant": return new Date(d.v as string);
    case "vector": return Vector.fromNumbers(d.v as number[]);
    case "bytea": return new Uint8Array(Buffer.from(d.v as string, "base64"));
    case "array": return (d.v as Desc[]).map(materialize);
    case "object": {
      const o: Record<string, unknown> = {};
      for (const key of Object.keys(d.v as object)) o[key] = materialize((d.v as never)[key]);
      return o;
    }
    default: throw new Error(`sql-fixture: unknown descriptor kind ${d.k}`);
  }
}

export function materializeArgs(args: Record<string, Desc>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const key of Object.keys(args)) o[key] = materialize(args[key]);
  return o;
}

// ── recording client ───────────────────────────────────────────────────────
export interface Step { sql: string; params: unknown[] }

export const FIXED_UUID = "018e4f2a-1234-7000-8000-000000000042"; // fixture uuid v7-shape
export const fixtureRow = {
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
 * The transcript is the capture target; the canned responses exist only to
 * keep the real Repository on its happy path (no error-path second probes).
 * Discrimination is by statement content because conflict-reporting writes are
 * one WITH statement: INSERT/UPDATE ride CTEs, while the outermost command is
 * a SELECT over the write CTE. This exact contract is documented for native
 * ports in harness/testee-protocol.md.
 */
export function makeRecorder(expectedBulkAffected = 1) {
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
export function normalizeSql(sql: string): string {
  return sql.replace(/tmp_(add|update|delete|old)_([a-z0-9_]+?)_[0-9a-f]{16}\b/g, "tmp_$1_$2_XXXXXXXXXXXXXXXX");
}

// ── the ONE operation dispatch — extractor and TS testee share this path ───
export async function invokeOperation(
  repo: Repository,
  entity: string,
  operation: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (entity !== "test_item") throw new Error(`sql-fixture: unknown entity ${entity}`);
  const actor = { actor: args.actor as string };
  switch (operation) {
    case "add": return repo.add(TestItemEntity, args.values as never, actor as never);
    case "update": return repo.update(TestItemEntity, args.payload as never, actor as never);
    case "delete": return repo.delete(TestItemEntity, args.match as never, actor as never);
    case "findByUUID": return repo.findByUUID(TestItemEntity, args.uuid as string);
    case "findAll": return repo.findAll(TestItemEntity, args.filter as never);
    case "addMany": return repo.addMany(TestItemEntity, args.rows as never, actor as never);
    case "updateMany": return repo.updateMany(TestItemEntity, args.rows as never, actor as never);
    case "deleteMany": return repo.deleteMany(TestItemEntity, args.rows as never, actor as never);
    default: throw new Error(`sql-fixture: unknown operation ${operation}`);
  }
}

/**
 * captureTranscript — run one operation against the real Repository over the
 * recording client and return the raw (un-normalized, native-params) steps.
 * The bulk responder rowCount follows the input row count, matching the
 * happy-path contract documented in the protocol.
 */
export async function captureTranscript(
  entity: string,
  operation: string,
  args: Record<string, unknown>,
): Promise<Step[]> {
  const bulkRows = Array.isArray(args.rows) ? args.rows.length : 1;
  const rec = makeRecorder(bulkRows);
  const repo = new Repository(rec as never, REPO_INTERNAL);
  await invokeOperation(repo, entity, operation, args);
  return rec.transcript;
}

// ── canonical case inputs — the SAME data is invoked and golden-recorded ───
export const CASE_INPUTS: Record<string, Record<string, unknown>> = {
  "add/plain": {
    values: { name: "fixture-item", note: "a note", enabled: true },
    actor: "fixture-actor",
  },
  "update/version-guard": {
    payload: { uuid: FIXED_UUID, name: "renamed", version: 1n },
    actor: "fixture-actor",
  },
  "delete/soft-delete": {
    match: { uuid: FIXED_UUID, version: 1n },
    actor: "fixture-actor",
  },
  "find-by-uuid/plain": { uuid: FIXED_UUID },
  "find-all/default-excluded-deleted": { filter: null },
  "add-many/temp-table-bulk": {
    rows: [
      { name: "bulk-a", note: null, enabled: true },
      { name: "bulk-b", note: "n2", enabled: false },
    ],
    actor: "fixture-actor",
  },
  "update-many/temp-table-bulk": {
    rows: [{ uuid: FIXED_UUID, version: 1n, name: "bulk-renamed-a" }],
    actor: "fixture-actor",
  },
  "delete-many/temp-table-bulk": {
    rows: [{ uuid: FIXED_UUID, version: 1n }],
    actor: "fixture-actor",
  },
};

export function describeArgs(args: Record<string, unknown>): Record<string, Desc> {
  const o: Record<string, Desc> = {};
  for (const key of Object.keys(args)) o[key] = describe(args[key]);
  return o;
}
