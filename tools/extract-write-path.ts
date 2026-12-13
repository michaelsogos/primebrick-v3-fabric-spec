/**
 * extract-write-path — behavioral write-path golden extraction.
 * Executes the case catalog through the REAL Repository on live PG via the
 * shared fixture path (tools/write-fixture.ts), masks volatiles with the
 * shared positional rule, writes golden/write-path/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeWriteScenario, makePool, maskWriteVolatileDeep, type WriteScenario } from "./write-fixture.ts";

const A = "00000000-0000-7000-8000-0000000000aa"; // arranged-row fixed uuid
const TS0 = "2025-01-01T00:00:00.000Z";

function arrangeRow(over: { name?: string; email?: string | null; description?: string | null; deleted?: boolean } = {}): string {
  const cols = [
    `'${A}'`,
    `'${over.name ?? "arranged-item"}'`,
    over.email === null ? "NULL" : `'${over.email ?? "arranged@example.com"}'`,
    over.note === null ? "NULL" : `'${over.note ?? "arranged description"}'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    "1",
    over.deleted ? `'${TS0}'` : "NULL",
    over.deleted ? `'fixture-seed'` : "NULL",
  ];
  return `INSERT INTO "__SCHEMA__".write_items (uuid, name, email, description, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES (${cols.join(",")})`;
}

const CASES: { id: string; scenario: WriteScenario }[] = [
  {
    id: "add/happy-path",
    scenario: {
      op: { kind: "add", payload: { name: "alpha", email: "alpha@example.com", description: "first" }, actor: "fixture-actor" },
    },
  },
  {
    id: "add/empty-payload-validation",
    scenario: {
      op: { kind: "add", payload: {}, actor: "fixture-actor" },
    },
  },
  {
    id: "add/unique-conflict-live",
    scenario: {
      arrange: { sql: [arrangeRow({ email: "taken@example.com" })] },
      op: { kind: "add", payload: { name: "other", email: "taken@example.com" }, actor: "fixture-actor" },
    },
  },
  {
    id: "update/happy-path",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "update", payload: { uuid: A, version: 1, description: "changed description" }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "update/stale-version",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "update", payload: { uuid: A, version: 99, description: "x" }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "update/missing-version",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "update", payload: { uuid: A, description: "x" }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "update/no-fields",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "update", payload: { uuid: A, version: 1 }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "delete/happy-soft",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "delete", payload: { uuid: A, version: 1 }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "delete/record-vanished",
    scenario: {
      op: { kind: "delete", payload: { uuid: A, version: 1 }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
  {
    id: "restore/happy-path",
    scenario: {
      arrange: { sql: [arrangeRow({ deleted: true })] },
      op: { kind: "restore", payload: { uuid: A, version: 1 }, actor: "fixture-actor", matchBy: "uuid" },
    },
  },
];

async function main() {
  const pool = makePool();
  const cases = [];
  try {
    for (const c of CASES) {
      const raw = await executeWriteScenario(pool, c.scenario);
      const outcome = maskWriteVolatileDeep(raw);
      cases.push({ id: c.id, input: { arrange: c.scenario.arrange ?? { sql: [] }, op: c.scenario.op }, outcome });
      console.log(`  captured ${c.id} — ${(outcome as { kind: string }).kind}`);
    }
  } finally {
    await pool.end();
  }
  const golden = {
    surface: "write-path",
    version: 1,
    generated_by: "extract-write-path.ts — real Repository execution on live PG (fixture schema), positional volatile masking",
    invariants: [
      "extraction env is the documented dev-machine PG (same DATABASE_URL as the dal suite) — behavioral-on-real-DB by definition",
      "uuid/timestamp values are positional-masked (<uuid-N>/<ts-N> in first-appearance order) — volatile by construction, positions deterministic",
      "bigint values carry tagged descriptors {k:bigint,v:decimal-digits} — the M1.5 frozen golden format",
      "thrown outcomes carry error name+message verbatim — enforcement vocabulary is contract",
      "audit rows are projected without entity uuid link breakage — entity_uuid masks consistently within a case",
    ],
    cases,
  };
  mkdirSync("golden/write-path", { recursive: true });
  writeFileSync("golden/write-path/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/write-path/vectors.json written — ${cases.length} cases`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
