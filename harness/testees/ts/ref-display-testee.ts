/**
 * ref-display-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL entityService composition. Per testee-protocol.md ref-display-run
 * op: execute the declared scenario against live PG via the shared fixture
 * path (tools/ref-display-fixture.ts — the SAME module the extractor
 * uses), report the raw captured outcome — never mask, never judge
 * (positional volatile masking is runner-side).
 */
import * as readline from "node:readline";
import { executeRefDisplayScenario, makePool, type RefDisplayScenario } from "../../../tools/ref-display-fixture.ts";

interface Req {
  id: string;
  op: "ref-display-run";
  input: RefDisplayScenario;
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "ref-display-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeRefDisplayScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "ref-display-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
