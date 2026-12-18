/**
 * nav-derivation-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL deriveEntityNav machinery. Executes scenarios via the SAME
 * fixture module the extractor uses (tools/nav-derivation-fixture.ts),
 * reports raw outcomes — never masks, never judges.
 */
import * as readline from "node:readline";
import { executeNavScenario, type NavScenario } from "../../../tools/nav-derivation-fixture.ts";
interface Req {
  id: string;
  op: "nav-derivation-run";
  input: NavScenario;
}
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "nav-derivation-run") throw new Error(`unknown op ${req.op}`);
    const outcome = executeNavScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "nav-derivation-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
