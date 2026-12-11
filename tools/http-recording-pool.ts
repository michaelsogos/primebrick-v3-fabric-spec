/**
 * http-recording-pool — driver-seam recording patch for HTTP extraction.
 *
 * The pg driver boundary is THE recording seam: pnpm-store dedupe makes
 * pg@8.23.1 one shared module instance across dal/sdk/boilerplate, so
 * patching Pool.prototype here means no bytes ever leave the process —
 * every Repository (decorated or not, tx-scoped or not) is recording-backed.
 * This is the same technique as M2.2's Repository-over-recording-client,
 * one level down, because the HTTP surface materializes responses through
 * dal internals that construct their own tx-scoped repositories.
 *
 * MUST be imported before any dal/sdk module — import order is evaluation
 * order, so extract-http.ts imports this file first.
 */
import pgModule from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { fixtureRow } from "./sql-fixture.ts";

const pg = (pgModule as unknown as { default?: typeof pgModule }).default ?? pgModule;

/** Per-case responder mode — set by the driver before each invocation.
 *  Extraction is strictly sequential, so mutable mode is deterministic. */
export const responderState = { mode: "happy" as "happy" | "empty-reads" };

export async function recordingQuery(text: unknown, params?: unknown[]) {
  if (process.env.DEBUG_SQL) console.error("SQL>", String(text).slice(0, 220));
  const sql = typeof text === "string" ? text : String((text as { text?: string })?.text ?? text);
  const rows: Record<string, unknown>[] = [];
  let rowCount = 0;
  const hasReturning = /\bRETURNING\b/i.test(sql);
  const isSelect = /^\s*(SELECT|WITH)\b/i.test(sql);
  // Pagination queries carry the COUNT(*) OVER() window aliased
  // _total_records — Repository.findByPage reads it off rows[0] and strips
  // it. The truthful canned row is the fixture row PLUS that window column.
  const isPaginated = /_total_records/i.test(sql);
  // empty-reads mode is total: every query shape sees zero rows — the same
  // truth an empty table would tell, so error paths emerge authentically.
  const emptyRead = responderState.mode === "empty-reads";

  if (!emptyRead) {
    if (hasReturning) {
      rows.push({ ...fixtureRow });
      rowCount = 1;
    } else if (isPaginated) {
      rows.push({ ...fixtureRow, _total_records: 1n });
      rowCount = 1;
    } else if (isSelect) {
      rows.push({ ...fixtureRow });
      rowCount = 1;
    } else {
      rowCount = 1; // writes without RETURNING succeed silently
    }
  }
  return { rows, rowCount, command: sql.split(/\s/)[0], oid: 0, fields: [] };
}

const recordingClient = () => ({
  query: (text: unknown, params?: unknown[]) => recordingQuery(text, params),
  release: () => {},
  on: () => recordingClient(),
});

type PoolProto = {
  Pool: { prototype: { query: unknown; connect: unknown } };
};

const proto = (pg as unknown as PoolProto).Pool.prototype;
proto.query = function patchedQuery(text: unknown, params?: unknown[]) {
  return recordingQuery(text, Array.isArray(params) ? params : undefined);
};
proto.connect = function patchedConnect() {
  return Promise.resolve(recordingClient());
};
