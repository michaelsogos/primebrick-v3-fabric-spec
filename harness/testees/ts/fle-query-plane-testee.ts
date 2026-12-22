/**
 * fle-query-plane-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL Dal-gateway entity service composition with the fixed-DEK fake
 * custody. Executes scenarios via the SAME fixture module the extractor
 * uses (tools/fle-query-plane-fixture.ts), reports raw outcomes — never
 * masks, never judges.
 */
import * as readline from "node:readline";
import { executeFleQpScenario, makePool, type FleQpScenario } from "../../../tools/fle-query-plane-fixture.ts";
interface Req {
  id: string;
  op: "fle-query-plane-run";
  input: FleQpScenario;
}
const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "fle-query-plane-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeFleQpScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "fle-query-plane-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
