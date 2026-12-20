/**
 * extract-write-modes-runtime — behavioral write-modes golden extraction.
 * Executes the case catalog through the REAL Dal/entityService on live PG
 * via the shared fixture path (tools/write-modes-fixture.ts), masks
 * volatiles with the shared positional rule, writes
 * golden/write-modes-runtime/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  executeWriteModeScenario,
  makePool,
  maskWriteVolatileDeep,
  type WriteModeScenario,
} from "./write-modes-fixture.ts";

const A = "00000000-0000-7000-8000-0000000000aa"; // arranged-row fixed uuid
const TS0 = "2025-01-01T00:00:00.000Z";

function arrangeRow(over: { name?: string; codice?: string | null; secret_note?: string | null } = {}): string {
  const cols = [
    `'${A}'`,
    `'${over.name ?? "arranged-original"}'`,
    over.codice === null || over.codice === undefined ? "NULL" : `'${over.codice}'`,
    over.secret_note === null || over.secret_note === undefined ? "NULL" : `'${over.secret_note}'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    "1",
  ];
  return `INSERT INTO "__SCHEMA__".write_mode_items (uuid, name, codice, secret_note, created_at, created_by, updated_at, updated_by, version) VALUES (${cols.join(",")})`;
}

const CASES: { id: string; scenario: WriteModeScenario }[] = [
  // ── write-only family — write-never-read across echo, composed reads,
  //    audit funnel; the leaf escape censused honestly. ──────────────────
  {
    id: "write-only/add-echo-excluded",
    scenario: {
      op: { kind: "add", payload: { name: "alpha", codice: "CODE-1", secret_note: "echo-hidden-secret" } },
    },
  },
  {
    id: "write-only/update-echo-excluded",
    scenario: {
      arrange: { sql: [arrangeRow({ secret_note: "initial-secret" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, secret_note: "rotated-secret" }, matchBy: "uuid" },
    },
  },
  {
    id: "write-only/leaf-read-returns-by-design",
    scenario: {
      arrange: { sql: [arrangeRow({ secret_note: "leaf-visible-secret" })] },
      op: { kind: "find-by-uuid", uuid: A },
    },
  },
  {
    id: "write-only/service-list-excluded",
    scenario: {
      arrange: { sql: [arrangeRow({ secret_note: "service-hidden-secret" })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "write-only/service-get-excluded",
    scenario: {
      arrange: { sql: [arrangeRow({ secret_note: "service-hidden-secret" })] },
      op: { kind: "svc-get", uuid: A },
    },
  },
  {
    id: "write-only/audit-fact-of-change-insert",
    scenario: {
      op: { kind: "add", payload: { name: "audited", secret_note: "audit-hidden-secret" } },
    },
  },
  {
    id: "write-only/audit-fact-of-change-update",
    scenario: {
      arrange: { sql: [arrangeRow({ secret_note: "before-rotation" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, name: "renamed", secret_note: "after-rotation" }, matchBy: "uuid" },
    },
  },

  // ── write-once family — the absolute freeze: refused change, refused
  //    resend, refused null-out; allowed first-set; atomic refusal. ──────
  {
    id: "write-once/frozen-after-create",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: "FROZEN-1" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, codice: "FROZEN-2" }, matchBy: "uuid" },
    },
  },
  {
    id: "write-once/same-value-resend-refused",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: "FROZEN-1" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, codice: "FROZEN-1" }, matchBy: "uuid" },
    },
  },
  {
    id: "write-once/null-out-refused",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: "FROZEN-1" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, codice: null }, matchBy: "uuid" },
    },
  },
  {
    id: "write-once/first-set-from-null-allowed",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: null })] },
      op: { kind: "update", payload: { uuid: A, version: 1, codice: "LATE-SET" }, matchBy: "uuid" },
    },
  },
  {
    id: "write-once/freeze-atomic-normal-untouched",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: "FROZEN-1" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, name: "changed-name", codice: "FROZEN-2" }, matchBy: "uuid" },
    },
  },
  {
    id: "write-once/update-without-key-succeeds",
    scenario: {
      arrange: { sql: [arrangeRow({ codice: "FROZEN-1" })] },
      op: { kind: "update", payload: { uuid: A, version: 1, name: "renamed-cleanly" }, matchBy: "uuid" },
    },
  },
];

async function main() {
  const pool = makePool();
  const cases = [];
  try {
    for (const c of CASES) {
      const raw = await executeWriteModeScenario(pool, c.scenario);
      const outcome = maskWriteVolatileDeep(raw);
      cases.push({ id: c.id, input: { arrange: c.scenario.arrange ?? { sql: [] }, op: c.scenario.op }, outcome });
      console.log(`  captured ${c.id} — ${(outcome as { kind: string }).kind}`);
    }
  } finally {
    await pool.end();
  }
  const golden = {
    surface: "write-modes-runtime",
    version: 1,
    generated_by: "extract-write-modes-runtime.ts — real Dal/entityService execution on live PG (fixture schema), positional volatile masking",
    invariants: [
      "extraction env is the documented dev-machine PG (same DATABASE_URL as the dal suite) — behavioral-on-real-DB by definition",
      "uuid/timestamp values are positional-masked (<uuid-N>/<ts-N> in first-appearance order) — volatile by construction, positions deterministic",
      "bigint values carry tagged descriptors {k:bigint,v:decimal-digits} — the M1.5 frozen golden format",
      "thrown outcomes carry error name+message verbatim — the absolute freeze vocabulary is contract",
      "write-only audit delta entries are EMPTY objects — fact-of-change without values is the censused funnel",
      "the leaf-read case returning the write-only column is the DESIGNED escape — censused honestly, never hidden",
    ],
    cases,
  };
  mkdirSync("golden/write-modes-runtime", { recursive: true });
  writeFileSync("golden/write-modes-runtime/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/write-modes-runtime/vectors.json written — ${cases.length} cases`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
