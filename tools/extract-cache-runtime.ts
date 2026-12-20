/**
 * extract-cache-runtime — golden extraction for the cache-runtime
 * behavioral surface. Runs every case through the ONE shared fixture
 * (tools/cache-fixture.ts) against live PG+Redis and freezes the outcomes.
 *
 * The golden corpus is NEVER hand-written: re-running this tool twice must
 * produce byte-identical output — the proof of determinism that the volatile
 * masking is complete.
 *
 *   bun tools/extract-cache-runtime.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  makeCachePool,
  executeCacheScenario,
  maskWriteVolatileDeep,
  type CacheScenario,
} from "./cache-fixture.ts";

interface GoldenCase {
  id: string;
  input: CacheScenario;
  outcome: unknown;
}

const A = "00000000-0000-7000-8000-0000000000aa";
const B = "00000000-0000-7000-8000-0000000000bb";
const ROW_A = `INSERT INTO "__SCHEMA__".cache_items (uuid, name, big_val) VALUES ('${A}', 'cached-original', 9007199254740993)`;

const CASES: { id: string; input: CacheScenario }[] = [
  {
    // first read is a miss: the row comes from the DB and the cache gains
    // the entry in the contract shape
    id: "read/miss-populates-cache",
    input: {
      arrange: { sql: [ROW_A] },
      ops: [{ kind: "findByUUID", uuid: A }],
    },
  },
  {
    // the row is mutated out-of-band after the cache is warm: the hit still
    // serves the cached truth — and the round-trip degrades bigint/Date
    // to strings, verbatim
    id: "read/hit-serves-cached-truth",
    input: {
      arrange: { sql: [ROW_A] },
      ops: [
        { kind: "findByUUID", uuid: A },
        {
          kind: "findByUUID",
          uuid: A,
          pre_sql: [`UPDATE "__SCHEMA__".cache_items SET name = 'MUTATED-OUT-OF-BAND' WHERE uuid = '${A}'`],
        },
      ],
    },
  },
  {
    // an entity without @Cached never materializes a cache key
    id: "read/non-cached-entity-passes-through",
    input: {
      arrange: { sql: [`INSERT INTO "__SCHEMA__".plain_items (uuid, name) VALUES ('${B}', 'plain-row')`] },
      ops: [{ kind: "findByUUID", entity: "plain", uuid: B }],
    },
  },
  {
    // update through the wrapper: the DB write lands, then the whole entity
    // prefix is evicted — no stale copy survives
    id: "write/update-invalidates-prefix",
    input: {
      arrange: { sql: [ROW_A] },
      ops: [
        { kind: "findByUUID", uuid: A },
        { kind: "update", payload: { uuid: A, version: 1, name: "edited-through-wrapper" }, matchBy: "uuid" },
      ],
    },
  },
  {
    // inserting a NEW row never invalidates: the primed key survives —
    // the new row was never cached, nothing existing changed
    id: "write/add-never-invalidates",
    input: {
      arrange: { sql: [ROW_A] },
      ops: [
        { kind: "findByUUID", uuid: A },
        { kind: "add", payload: { name: "second-row" } },
      ],
    },
  },
  {
    // redis dead: the read still returns the correct DB row — the cache is
    // a feature, never a requirement
    id: "failure/cache-down-read-falls-through",
    input: {
      cache_dead: true,
      arrange: { sql: [ROW_A] },
      ops: [{ kind: "findByUUID", uuid: A }],
    },
  },
  {
    // redis dead: the write succeeds and persists — invalidation failure is
    // a warn, never a blocking error
    id: "failure/cache-down-write-succeeds",
    input: {
      cache_dead: true,
      arrange: { sql: [ROW_A] },
      ops: [{ kind: "update", payload: { uuid: A, version: 1, name: "written-despite-dead-cache" }, matchBy: "uuid" }],
    },
  },
  {
    // a stale-version write conflicts (ERR01) — and the failure itself
    // evicts the key: staleness from out-of-band writes self-heals
    id: "conflict/guarded-write-evicts-key",
    input: {
      arrange: { sql: [ROW_A] },
      ops: [
        { kind: "findByUUID", uuid: A },
        { kind: "update", payload: { uuid: A, version: 99, name: "stale-version-write" }, matchBy: "uuid" },
      ],
    },
  },
];

async function main(): Promise<void> {
  const pool = makeCachePool();
  const out: GoldenCase[] = [];
  try {
    for (const c of CASES) {
      const raw = await executeCacheScenario(pool as never, c.input);
      out.push({ id: c.id, input: c.input, outcome: maskWriteVolatileDeep(raw) });
      console.log(`  extracted ${c.id}`);
    }
  } finally {
    await (pool as never as { end(): Promise<void> }).end();
  }
  mkdirSync("golden/cache-runtime", { recursive: true });
  const golden = {
    version: 1,
    surface: "cache-runtime",
    generated_by: "tools/extract-cache-runtime.ts — extraction-generated, never hand-written",
    cases: out,
  };
  writeFileSync("golden/cache-runtime/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`golden/cache-runtime/vectors.json — ${out.length} cases frozen`);
}

await main();
