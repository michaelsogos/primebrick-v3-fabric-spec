/**
 * extract-dal-error-mapping.ts — extraction of the dal-error-mapping golden
 * surface. Drives the REAL reference `mapDalError` (sdk dist) over the full
 * census matrix and freezes the outcomes. The mapper is a pure function keyed
 * structurally on err.code/err.detail — inputs are data-shaped error facts
 * ({code, message, detail?}), exactly what node-pg and the DalError classes
 * carry. Run: bun tools/extract-dal-error-mapping.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { mapDalError } from "../../primebrick-v3-sdk/dist/errors/dal-error-mapper.js";

const OUT = "golden/dal-error-mapping/vectors.json";

interface CaseInput {
  /** the wire code — err.code on the reference shape; absent means no code. */
  code?: string;
  message?: string;
  /** detail as the TS DalError carries it (native object) OR as node-pg
   *  carries it (jsonb string) — both shapes are censused, they must produce
   *  identical outcomes (parseDetail normalizes). */
  detail?: unknown;
  /** non-Error negative probes: "string" feeds a bare string, "null-object"
   *  feeds null — the mapper must refuse both with null. */
  non_error?: "string" | "null-object";
}

interface Case {
  id: string;
  input: CaseInput;
}

const INSTANCE = "/api/v1/entities/test_item";

const BULK_DETAIL = { stale: 2, entity: "test_item", table: "test_items", rows: [{ uuid: "u1" }, { uuid: "u2" }] };

const CASES: Case[] = [
  // ─── PG-originated family — detail as jsonb STRING (the node-pg wire shape)
  { id: "err01-optimistic-concurrency", input: { code: "ERR01", message: "Optimistic Concurrency Violation", detail: JSON.stringify(BULK_DETAIL) } },
  { id: "err02-missing-version", input: { code: "ERR02", message: "Entity TestItemEntity: update requires version" } },
  { id: "err03-record-vanished", input: { code: "ERR03", message: "Entity TestItemEntity: record vanished — the row was deleted by another writer between read and write." } },
  { id: "err04-unique-conflict", input: { code: "ERR04", message: "duplicate key", detail: JSON.stringify({ uuid: "018e4f2a-1234-7000-8000-000000000042", constraint: "test_items_name_key", keys: { name: "fixture" }, conflicts: 1, rows: [{ uuid: "u1" }] }) } },
  { id: "err05-unique-conflict-deleted", input: { code: "ERR05", message: "duplicate key on deleted", detail: JSON.stringify({ uuid: "u-del", constraint: "test_items_name_key", conflicts: 1, rows: [] }) } },
  { id: "err06-bulk-timeout", input: { code: "ERR06", message: "bulk tx exceeded wall-clock" } },
  { id: "err07-statement-timeout", input: { code: "57014", message: "canceling statement due to statement timeout" } },
  { id: "err08-raw-unique-violation", input: { code: "23505", message: "duplicate key value violates unique constraint" } },
  { id: "err09-invalid-match-selector", input: { code: "ERR09", message: "matchBy prop note is not @Unique/@Key", detail: { matchBy: "note" } } },
  { id: "err10-identity-conflict", input: { code: "ERR10", message: "id+uuid incoherent", detail: { match: { id: 1 }, table: "test_items" } } },
  { id: "err11-circular-reference", input: { code: "ERR11", message: "reversed pair exists", detail: JSON.stringify({ uuid: "u-pair", constraint: "pair_idx", keys: { a: "1" }, conflicts: 1, rows: [] }) } },
  { id: "err12-write-once-freeze", input: { code: "ERR12", message: "write-once frozen", detail: JSON.stringify({ frozen: 1, rows: [{ uuid: "u1", frozen_columns: ["code"] }] }) } },
  { id: "err13-page-size-exceeded", input: { code: "ERR13", message: "Invalid page_size \"251\" — maximum is 250" } },
  { id: "err14-reason-orphaning", input: { code: "ERR14", message: "deletion would orphan active path" } },
  // ─── TS-originated family
  { id: "page-out-of-range", input: { code: "PAGE_OUT_OF_RANGE", message: "page 5 exceeds last_page 2", detail: { page: 5, last_page: 2, total: 30 } } },
  { id: "not-found", input: { code: "NOT_FOUND", message: "The requested TestItemEntity could not be found" } },
  { id: "validation", input: { code: "VALIDATION", message: "Invalid filter field \"secret\" — allowed: name" } },
  { id: "unknown-column", input: { code: "UNKNOWN_COLUMN", message: "add: unknown column/property bogus" } },
  { id: "multiple-rows", input: { code: "MULTIPLE_ROWS", message: "finder returned 2 rows" } },
  // ─── detail-shape duality — object detail must produce the SAME outcome as the jsonb string
  { id: "err01-detail-as-object", input: { code: "ERR01", message: "Optimistic Concurrency Violation", detail: BULK_DETAIL } },
  { id: "err01-no-detail", input: { code: "ERR01", message: "Optimistic Concurrency Violation" } },
  // ─── negative family — the mapper refuses with null, the caller falls to 500
  { id: "unknown-code-null", input: { code: "SOME_FUTURE_CODE", message: "unmapped" } },
  { id: "fle-secured-query-null", input: { code: "FLE_SECURED_QUERY", message: "sort references secured column 'secret_note' — secured columns are never SQL-queryable (the RAM query index is the only query plane); refusing the query instead of silently lying" } },
  { id: "no-code-null", input: { message: "plain error without a code" } },
  { id: "string-input-null", input: { non_error: "string" } },
  { id: "null-input-null", input: { non_error: "null-object" } },
];

function buildError(input: CaseInput): unknown {
  if (input.non_error === "string") return "a bare string failure";
  if (input.non_error === "null-object") return null;
  const err = new Error(input.message ?? "") as Error & { code?: string; detail?: unknown };
  if (input.code !== undefined) err.code = input.code;
  if (input.detail !== undefined) err.detail = input.detail;
  return err;
}

function main() {
  const outcomes: unknown[] = [];
  for (const c of CASES) {
    const mapped = mapDalError(buildError(c.input), INSTANCE);
    outcomes.push({ id: c.id, input: c.input, outcome: mapped ?? null });
  }
  mkdirSync("golden/dal-error-mapping", { recursive: true });
  const doc = {
    surface: "dal-error-mapping",
    version: 1,
    generated_by: "tools/extract-dal-error-mapping.ts — REAL sdk mapDalError driven over the census matrix; outcomes frozen",
    invariants: [
      "the mapper is pure — keyed structurally on err.code/err.detail, zero I/O",
      "detail duality: jsonb-string (PG wire) and native object (TS DalError) normalize to identical outcomes",
      "null outcome = unmapped — the server boundary falls to the generic 500 crash mapping; FLE_SECURED_QUERY is frozen unmapped (documented upstream census gap, error-mapping.mdx: every raised code must be mapped)",
    ],
    cases: outcomes,
  };
  writeFileSync(OUT, JSON.stringify(doc, null, 1) + "\n");
  console.log(`extracted ${outcomes.length} cases → ${OUT}`);
}

main();
