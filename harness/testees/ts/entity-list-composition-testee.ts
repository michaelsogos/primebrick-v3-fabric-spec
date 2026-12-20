/**
 * entity-list-composition-testee (TS reference) — thin stdin/stdout adapter
 * over the REAL Dal-gateway entity service composition. Executes scenarios
 * via the SAME fixture module the extractor uses (tools/list-composition-
 * fixture.ts), reports raw outcomes — never masks, never judges.
 */
import * as readline from "node:readline";
import { executeListScenario, makePool, type ListScenario } from "../../../tools/list-composition-fixture.ts";
interface Req {
  id: string;
  op: "list-composition-run";
  input: ListScenario;
}
const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "list-composition-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeListScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "list-composition-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
