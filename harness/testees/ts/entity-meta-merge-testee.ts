/**
 * entity-meta-merge-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL withColumnConstraints merge machinery. Executes scenarios via
 * the SAME fixture module the extractor uses (tools/meta-merge-fixture.ts),
 * reports raw outcomes — never masks, never judges.
 */
import * as readline from "node:readline";
import { executeMergeScenario, type MergeScenario } from "../../../tools/meta-merge-fixture.ts";
interface Req {
  id: string;
  op: "meta-merge-run";
  input: MergeScenario;
}
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "meta-merge-run") throw new Error(`unknown op ${req.op}`);
    const outcome = executeMergeScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "meta-merge-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
