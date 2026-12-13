/**
 * extract-read-path — behavioral read-path golden extraction.
 * Executes the case catalog through the REAL Repository on live PG via the
 * shared fixture path (tools/read-fixture.ts), masks volatiles with the
 * shared positional rule, writes golden/read-path/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeReadScenario, makePool, type ReadScenario } from "./read-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

// arranged-row fixed uuids — valid v7 shape (findByUUID validates the format
// before ever hitting the database).
const U1 = "00000000-0000-7000-8000-000000000001";
const U2 = "00000000-0000-7000-8000-000000000002";
const U3 = "00000000-0000-7000-8000-000000000003";
const U4 = "00000000-0000-7000-8000-000000000004";
const U5 = "00000000-0000-7000-8000-000000000005";
const TS0 = "2025-01-01T00:00:00.000Z";

function arrangeRow(over: {
  uuid?: string;
  name?: string;
  description?: string | null;
  price?: string | null;
  active?: boolean;
  attrs?: string | null;
  day?: string | null;
  version?: number;
  deleted?: boolean;
} = {}): string {
  const cols = [
    `'${over.uuid ?? U1}'`,
    `'${over.name ?? "arranged-item"}'`,
    over.description === null ? "NULL" : `'${over.description ?? "arranged description"}'`,
    over.price === null ? "NULL" : over.price === undefined ? "'19.99'" : `'${over.price}'`,
    over.active === false ? "false" : "true",
    over.attrs === null ? "NULL" : over.attrs === undefined ? `'{"color":"red","size":3}'::jsonb` : `'${over.attrs}'::jsonb`,
    over.day === null ? "NULL" : over.day === undefined ? "'2025-03-04'" : `'${over.day}'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    `'${TS0}'`,
    `'fixture-seed'`,
    `${over.version ?? 1}`,
    over.deleted ? `'${TS0}'` : "NULL",
    over.deleted ? `'fixture-seed'` : "NULL",
  ];
  return `INSERT INTO "__SCHEMA__".read_items (uuid, name, description, price, active, attrs, day, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES (${cols.join(",")})`;
}

/** the standard three-row dataset — one soft-deleted, varied typed values:
 *  row order in the table is insertion order (identity ids 1,2,3 — the
 *  schema is dropped and recreated per scenario, so identity restart is
 *  deterministic by construction). */
function standardRows(): string[] {
  return [
    arrangeRow({ uuid: U1, name: "alpha", price: "10.50", active: true, day: "2025-01-10" }),
    arrangeRow({ uuid: U2, name: "bravo", price: "20.75", active: false, day: "2025-02-15", attrs: '{"color":"blue","size":7}' }),
    arrangeRow({ uuid: U3, name: "charlie", price: "30.00", active: true, day: "2025-03-20", deleted: true }),
  ];
}

const CASES: { id: string; scenario: ReadScenario }[] = [
  {
    id: "find-by-uuid/hit-full-hydration",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "find-by-uuid", uuid: U1 },
    },
  },
  {
    id: "find-by-uuid/missing-throw",
    scenario: {
      op: { kind: "find-by-uuid", uuid: U1 },
    },
  },
  {
    id: "find-by-uuid/missing-null",
    scenario: {
      op: { kind: "find-by-uuid", uuid: U1, throwIfNotFound: false },
    },
  },
  {
    id: "find-by-uuid/invalid-uuid-validation",
    scenario: {
      op: { kind: "find-by-uuid", uuid: "not-a-uuid" },
    },
  },
  {
    id: "find-by-id/hit-bigint-key",
    scenario: {
      arrange: { sql: [arrangeRow()] },
      op: { kind: "find-by-id", id: { k: "bigint", v: "1" } },
    },
  },
  {
    id: "find/filter-hit",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find", filters: [{ field: "name", op: "=", value: "bravo" }] },
    },
  },
  {
    id: "find/no-match-throw",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find", filters: [{ field: "name", op: "=", value: "nobody" }] },
    },
  },
  {
    id: "find/no-match-null",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find", throwIfNotFound: false, filters: [{ field: "name", op: "=", value: "nobody" }] },
    },
  },
  {
    id: "find-all/default-excludes-deleted",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find-all", sorting: [{ field: "name", dir: "ASC" }] },
    },
  },
  {
    id: "find-all/included-sees-all",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find-all", deletedRecords: "INCLUDED", sorting: [{ field: "name", dir: "ASC" }] },
    },
  },
  {
    id: "find-all/only-deleted",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "find-all", deletedRecords: "ONLY", sorting: [{ field: "name", dir: "ASC" }] },
    },
  },
  {
    id: "find-all/sorting-multi-key",
    scenario: {
      arrange: { sql: [
        arrangeRow({ uuid: U1, name: "zulu", active: true }),
        arrangeRow({ uuid: U2, name: "alpha", active: true }),
        arrangeRow({ uuid: U3, name: "mike", active: false }),
      ] },
      op: { kind: "find-all", sorting: [{ field: "active", dir: "DESC" }, { field: "name", dir: "ASC" }] },
    },
  },
  {
    id: "find-all/filter-operators-combo",
    scenario: {
      arrange: { sql: standardRows() },
      op: {
        kind: "find-all",
        filters: [
          { field: "name", op: "ILIKE", value: "%a%" },
          { field: "price", op: ">=", value: "15.00" },
        ],
        sorting: [{ field: "name", dir: "ASC" }],
      },
    },
  },
  {
    id: "find-by-page/happy-window-total",
    scenario: {
      arrange: { sql: [
        arrangeRow({ uuid: U1, name: "a1" }),
        arrangeRow({ uuid: U2, name: "a2" }),
        arrangeRow({ uuid: U3, name: "a3" }),
        arrangeRow({ uuid: U4, name: "a4" }),
        arrangeRow({ uuid: U5, name: "a5" }),
      ] },
      op: { kind: "find-by-page", page: 2, recordsPerPage: 2, sorting: [{ field: "name", dir: "ASC" }] },
    },
  },
  {
    id: "find-by-page/invalid-page-validation",
    scenario: {
      op: { kind: "find-by-page", page: 0, recordsPerPage: 2 },
    },
  },
  {
    id: "exists/true",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "exists", filters: [{ field: "name", op: "=", value: "alpha" }] },
    },
  },
  {
    id: "exists/false",
    scenario: {
      arrange: { sql: standardRows() },
      op: { kind: "exists", filters: [{ field: "name", op: "=", value: "nobody" }] },
    },
  },
];

async function main(): Promise<void> {
  const pool = makePool();
  const cases: unknown[] = [];
  try {
    for (const c of CASES) {
      const raw = await executeReadScenario(pool, c.scenario);
      cases.push({ id: c.id, input: c.scenario, outcome: maskWriteVolatileDeep(raw) });
      console.log(`extracted ${c.id}: ${(raw as { kind: string }).kind}`);
    }
  } finally {
    await pool.end();
  }
  const golden = {
    surface: "read-path",
    version: 1,
    generated_by: "tools/extract-read-path.ts — behavioral execution on live PG, never hand-edited",
    cases,
  };
  mkdirSync("golden/read-path", { recursive: true });
  writeFileSync("golden/read-path/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/read-path/vectors.json written — ${cases.length} cases`);
}

await main();
