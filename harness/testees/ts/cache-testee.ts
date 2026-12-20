/**
 * cache-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * production cache wiring — withCache around a real DAL Repository on live
 * PG+Redis. Per testee-protocol.md cache-run op: execute the declared
 * scenario via the shared fixture path (tools/cache-fixture.ts — the SAME
 * module the extractor uses), report the raw captured outcome — never mask,
 * never judge (positional volatile masking is runner-side).
 */
import * as readline from "node:readline";
import { executeCacheScenario, makeCachePool, type CacheScenario } from "../../../tools/cache-fixture.ts";

interface Req {
  id: string;
  op: "cache-run";
  input: CacheScenario;
}

const pool = makeCachePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "cache-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeCacheScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "cache-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
