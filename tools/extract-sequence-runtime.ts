/**
 * extract-sequence-runtime — golden extraction for the sequence-runtime
 * behavioral surface. Runs every case through the ONE shared fixture
 * (tools/sequence-fixture.ts) against live PG and freezes the outcomes.
 *
 * The golden corpus is NEVER hand-written: re-running this tool twice must
 * produce byte-identical output — the proof of determinism that the volatile
 * masking is complete.
 *
 *   bun tools/extract-sequence-runtime.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  makePool,
  executeSequenceScenario,
  maskWriteVolatileDeep,
  type SequenceScenario,
} from "./sequence-fixture.ts";

interface GoldenCase {
  id: string;
  input: SequenceScenario;
  outcome: unknown;
}

const CASES: { id: string; input: SequenceScenario }[] = [
  {
    id: "omission/first-allocation-renders-start",
    input: {
      ops: [{ kind: "add", payload: { note: "first", required_col: "a" } }],
    },
  },
  {
    id: "omission/increments-on-second-write",
    input: {
      ops: [
        { kind: "add", payload: { note: "first", required_col: "a" } },
        { kind: "add", payload: { note: "second", required_col: "b" } },
      ],
    },
  },
  {
    id: "omission/catalog-materialized-on-first-use",
    input: {
      ops: [{ kind: "add", payload: { note: "first", required_col: "a" } }],
    },
  },
  {
    // arrange a row as an import would leave it: numero NULL, never allocated.
    // Editing it must NOT allocate — the number never appears retroactively.
    id: "omission/update-never-reallocates",
    input: {
      arrange: {
        sql: [
          `INSERT INTO "__SCHEMA__".seq_orders (uuid, note, required_col) VALUES ('00000000-0000-7000-8000-0000000000aa', 'imported', 'x')`,
        ],
      },
      ops: [
        { kind: "update", payload: { uuid: "00000000-0000-7000-8000-0000000000aa", version: 1, note: "edited" }, matchBy: "uuid" },
      ],
    },
  },
  {
    id: "refusal/raw-literal-rejected",
    input: {
      ops: [{ kind: "add", payload: { note: "hack", required_col: "a", numero: "ORD-HACK-1" } }],
    },
  },
  {
    id: "directive/uuid-allocation-shares-series",
    input: {
      ops: [
        { kind: "add", payload: { note: "first", required_col: "a" } },
        { kind: "add", payload: { note: "directive", required_col: "b", numero: { seq: "__SEQNUM_UUID__" } } },
      ],
    },
  },
  {
    // a catalog sequence carrying date tokens, selected by uuid with the
    // business date pinned — the deterministic shape of backdated invoices:
    // the render and the period key both follow `at`, never wall-clock.
    id: "directive/at-fixed-date-renders-date-tokens",
    input: {
      arrange: {
        sql: [
          `INSERT INTO "__SCHEMA__".sequences (uuid, name, pattern, step, start, tz) VALUES ('00000000-0000-7000-8000-0000000000bb', 'invoices.numero', 'FAT-{yyyy}-{seq:4}', 1, 1, 'UTC')`,
        ],
      },
      ops: [
        {
          kind: "add",
          payload: {
            note: "dated",
            required_col: "a",
            numero: { seq: { uuid: "00000000-0000-7000-8000-0000000000bb", at: "2024-06-15T10:00:00.000Z" } },
          },
        },
      ],
    },
  },
  {
    id: "directive/step-start-honored",
    input: {
      ops: [
        {
          kind: "add",
          payload: {
            note: "big-steps",
            required_col: "a",
            numero: { seq: { pattern: "STP-{seq:4}", step: "10", start: "100", tz: "UTC" } },
          },
        },
        {
          kind: "add",
          payload: {
            note: "big-steps-2",
            required_col: "b",
            numero: { seq: { pattern: "STP-{seq:4}", step: "10", start: "100", tz: "UTC" } },
          },
        },
      ],
    },
  },
  {
    id: "atomicity/write-failure-rolls-counter-back",
    input: {
      ops: [
        { kind: "add", payload: { note: "valid", required_col: "a" } },
        // required_col omitted → the INSERT violates NOT NULL after the
        // counter claim: the one-transaction contract must roll both back
        { kind: "add", payload: { note: "broken" } as never },
      ],
    },
  },
];

async function main(): Promise<void> {
  const pool = makePool();
  const out: GoldenCase[] = [];
  try {
    for (const c of CASES) {
      const raw = await executeSequenceScenario(pool as never, c.input);
      out.push({ id: c.id, input: c.input, outcome: maskWriteVolatileDeep(raw) });
      console.log(`  extracted ${c.id}`);
    }
  } finally {
    await (pool as never as { end(): Promise<void> }).end();
  }
  mkdirSync("golden/sequence-runtime", { recursive: true });
  const golden = {
    version: 1,
    surface: "sequence-runtime",
    generated_by: "tools/extract-sequence-runtime.ts — extraction-generated, never hand-written",
    cases: out,
  };
  writeFileSync("golden/sequence-runtime/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/sequence-runtime/vectors.json — ${out.length} cases frozen`);
}

await main();
