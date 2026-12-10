/**
 * extract-sql — M2.2/M2.3: golden capture of the SQL the DAL generates, per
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
 * (clock_timestamp()/uuidv7() inside the SQL text — verified in source);
 * caller inputs are fixed fixtures. The ONE volatile residue is the
 * temp-table random suffix (repository.ts:4211) — normalized to a stable
 * placeholder per the surface rule in spec/golden-format.md (mask, never
 * byte-mute).
 *
 * Replayability (M2.3): every case carries `input` — the exact operation
 * arguments as tagged descriptors — so a conformance testee can be driven
 * from the golden alone. The SAME CASE_INPUTS data is invoked here and
 * recorded there: capture truthfulness is structural, never editorial.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  CASE_INPUTS, captureTranscript, describeArgs, describe, normalizeSql,
  type Desc,
} from "./sql-fixture.ts";

interface CaseOut {
  id: string; op: string; entity: string;
  input: Record<string, Desc>;
  transcript: { sql: string; params: Desc[] }[];
}

// case order is contractual — same order since the M2.2 extraction
const CASES: [id: string, op: string][] = [
  ["add/plain", "add"],
  ["update/version-guard", "update"],
  ["delete/soft-delete", "delete"],
  ["find-by-uuid/plain", "findByUUID"],
  ["find-all/default-excluded-deleted", "findAll"],
  ["add-many/temp-table-bulk", "addMany"],
  ["update-many/temp-table-bulk", "updateMany"],
  ["delete-many/temp-table-bulk", "deleteMany"],
];

const cases: CaseOut[] = [];
for (const [id, op] of CASES) {
  const inputNative = CASE_INPUTS[id];
  try {
    const transcript = await captureTranscript("test_item", op, inputNative);
    cases.push({
      id,
      op,
      entity: "test_item",
      input: describeArgs(inputNative),
      transcript: transcript.map((s) => ({
        sql: normalizeSql(s.sql),
        params: s.params.map(describe),
      })),
    });
  } catch (e) {
    throw new Error(`${id}: operation threw mid-transcript — ${String(e).slice(0, 200)}`);
  }
}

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
