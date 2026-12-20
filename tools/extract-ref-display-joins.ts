/**
 * extract-ref-display-joins — behavioral ref-display golden extraction.
 * Executes the case catalog through the REAL entityService composition on
 * live PG via the shared fixture path (tools/ref-display-fixture.ts), masks
 * volatiles with the shared positional rule, writes
 * golden/ref-display-joins/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  executeRefDisplayScenario,
  makePool,
  maskWriteVolatileDeep,
  type RefDisplayScenario,
} from "./ref-display-fixture.ts";

// fixed arrange identities — version-6-shaped so they can never collide
// with the uuidv7 volatile mask.
const CUST_A = "00000000-0000-6000-8000-0000000000aa"; // Rossi SRL / C-100
const CUST_B = "00000000-0000-6000-8000-0000000000bb"; // Bianchi SPA / codice NULL
const CARRIER = "00000000-0000-6000-8000-0000000000cc"; // Corriere Espresso
const ORDER = "00000000-0000-6000-8000-0000000000dd";
const ORPHAN = "00000000-0000-6000-8000-0000000000ee"; // points nowhere
const GHOST = "00000000-0000-6000-8000-0000000000ff"; // unregistered-target value
const TS0 = "2025-01-01T00:00:00.000Z";

function arrangeCustomer(uuid: string, ragione: string, codice: string | null): string {
  return `INSERT INTO "__SCHEMA__".ref_customers (uuid, ragione_sociale, codice, created_at, created_by, updated_at, updated_by, version)
    VALUES ('${uuid}', '${ragione}', ${codice === null ? "NULL" : `'${codice}'`}, '${TS0}', 'fixture-seed', '${TS0}', 'fixture-seed', 1)`;
}
function arrangeCarrier(): string {
  return `INSERT INTO "__SCHEMA__".ref_carriers (uuid, label, created_at, created_by, updated_at, updated_by, version)
    VALUES ('${CARRIER}', 'Corriere Espresso', '${TS0}', 'fixture-seed', '${TS0}', 'fixture-seed', 1)`;
}
function arrangeOrder(over: { uuid?: string; note?: string; customer?: string | null; carrier?: string | null; ghost?: string | null } = {}): string {
  const v = (x: string | null | undefined) => (x === null || x === undefined ? "NULL" : `'${x}'`);
  return `INSERT INTO "__SCHEMA__".ref_orders (uuid, note, customer_uuid, carrier_uuid, ghost_uuid, created_at, created_by, updated_at, updated_by, version)
    VALUES ('${over.uuid ?? ORDER}', '${over.note ?? "the-order"}', ${v(over.customer)}, ${v(over.carrier)}, ${v(over.ghost)}, '${TS0}', 'fixture-seed', '${TS0}', 'fixture-seed', 1)`;
}

const CASES: { id: string; scenario: RefDisplayScenario }[] = [
  {
    id: "linked/composite-template-rendered-list",
    scenario: {
      arrange: { sql: [arrangeCustomer(CUST_A, "Rossi SRL", "C-100"), arrangeOrder({ customer: CUST_A })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "linked/composite-template-rendered-get",
    scenario: {
      arrange: { sql: [arrangeCustomer(CUST_A, "Rossi SRL", "C-100"), arrangeOrder({ customer: CUST_A })] },
      op: { kind: "svc-get", uuid: ORDER },
    },
  },
  {
    id: "null-ref/name-null-propagates",
    scenario: {
      arrange: { sql: [arrangeCustomer(CUST_A, "Rossi SRL", "C-100"), arrangeOrder({ customer: null })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "orphan-ref/fallback-raw-uuid-text",
    scenario: {
      arrange: { sql: [arrangeOrder({ customer: ORPHAN })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "partial-null-token/empty-segment-rendered",
    scenario: {
      arrange: { sql: [arrangeCustomer(CUST_B, "Bianchi SPA", null), arrangeOrder({ customer: CUST_B })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "unregistered-target/no-join-no-name",
    scenario: {
      arrange: { sql: [arrangeOrder({ customer: null, ghost: GHOST })] },
      op: { kind: "svc-list" },
    },
  },
  {
    id: "multi-ref/two-targets-same-row",
    scenario: {
      arrange: { sql: [arrangeCustomer(CUST_A, "Rossi SRL", "C-100"), arrangeCarrier(), arrangeOrder({ customer: CUST_A, carrier: CARRIER })] },
      op: { kind: "svc-list" },
    },
  },
];

const pool = makePool();
try {
  const cases = [];
  for (const c of CASES) {
    const raw = await executeRefDisplayScenario(pool, c.scenario);
    cases.push({ id: c.id, input: c.scenario, outcome: maskWriteVolatileDeep(raw) });
    process.stdout.write(`extracted ${c.id}\n`);
  }
  mkdirSync("golden/ref-display-joins", { recursive: true });
  writeFileSync(
    "golden/ref-display-joins/vectors.json",
    JSON.stringify(
      {
        surface: "ref-display-joins",
        version: 1,
        generated_by: "tools/extract-ref-display-joins.ts — extraction output, never hand-edit",
        cases,
      },
      null,
      1,
    ) + "\n",
  );
  process.stdout.write("golden/ref-display-joins/vectors.json written\n");
} finally {
  await pool.end();
}
