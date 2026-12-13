/**
 * extract-events — behavioral events-emission golden extraction.
 * Executes the case catalog through the REAL entityService write path on
 * live PG with the REAL NATS event port on the live broker, captures from
 * the stream (unsealed), masks volatiles with the shared positional rule,
 * writes golden/events/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeEventsScenario, type EventsScenario } from "./events-fixture.ts";
import { makePool, maskWriteVolatileDeep } from "./write-fixture.ts";

const A = "00000000-0000-7000-8000-0000000000aa"; // arranged-row fixed uuid
const TS0 = "2025-01-01T00:00:00.000Z";

function arrangeRow(over: { name?: string; email?: string | null; description?: string | null; deleted?: boolean } = {}): string {
  const cols = [
    `'${A}'`,
    `'${over.name ?? "arranged-item"}'`,
    over.email === null ? "NULL" : `'${over.email ?? "arranged@example.com"}'`,
    over.description === null ? "NULL" : `'${over.description ?? "arranged description"}'`,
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

const CASES: { id: string; scenario: EventsScenario }[] = [
  {
    id: "add/emits-create-event",
    scenario: {
      op: { kind: "create", payload: { name: "alpha", email: "alpha@example.com", description: "first" }, actor: "fixture-actor" },
    },
  },
  {
    id: "update/emits-update-event",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "update", payload: { uuid: A, version: 1, description: "changed description" }, actor: "fixture-actor" },
    },
  },
  {
    id: "delete/emits-delete-event",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "delete", payload: { uuid: A, version: 1 }, actor: "fixture-actor" },
    },
  },
  {
    id: "restore/emits-restore-event",
    scenario: {
      arrange: { sql: [arrangeRow({ deleted: true })] },
      op: { kind: "restore", payload: { uuid: A, version: 1 }, actor: "fixture-actor" },
    },
  },
  {
    id: "add/unique-conflict-zero-events",
    scenario: {
      arrange: { sql: [arrangeRow({ email: "taken@example.com" })] },
      op: { kind: "create", payload: { name: "other", email: "taken@example.com" }, actor: "fixture-actor" },
    },
  },
  {
    id: "add/no-port-zero-events",
    scenario: {
      op: { kind: "create", payload: { name: "silent", email: "silent@example.com" }, actor: "fixture-actor", withPort: false },
    },
  },
];

async function main(): Promise<void> {
  const pool = makePool();
  const cases: unknown[] = [];
  try {
    for (const c of CASES) {
      const raw = await executeEventsScenario(pool, c.scenario);
      cases.push({ id: c.id, input: c.scenario, outcome: maskWriteVolatileDeep(raw) });
      console.log(`extracted ${c.id}: ${(raw as { kind: string }).kind} events=${((raw as { events?: unknown[] }).events ?? []).length}`);
    }
  } finally {
    await pool.end();
  }
  const golden = {
    surface: "events",
    version: 1,
    generated_by: "tools/extract-events.ts — behavioral execution on live PG+NATS, never hand-edited",
    cases,
  };
  mkdirSync("golden/events", { recursive: true });
  writeFileSync("golden/events/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/events/vectors.json written — ${cases.length} cases`);
}

await main();
