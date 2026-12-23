/**
 * fle-erasure-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL chain: write path + obliviateRows primitive + post-erasure read/write
 * paths, over the TRUE MeshDekCustody on the documented mesh double.
 * Executes scenarios via the SAME fixture module the extractor uses
 * (tools/fle-erasure-fixture.ts), reports raw outcomes — never masks,
 * never judges.
 */
import * as readline from "node:readline";
import { executeFleEraScenario, makePool, type EraScenario } from "../../../tools/fle-erasure-fixture.ts";
interface Req {
  id: string;
  op: "fle-erasure-run";
  input: EraScenario;
}
const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "fle-erasure-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeFleEraScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "fle-erasure-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
