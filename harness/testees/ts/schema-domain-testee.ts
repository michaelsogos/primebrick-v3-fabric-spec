/**
 * schema-domain-testee (TS reference) — thin stdin/stdout adapter over the
 * shared fixture path (tools/schema-domain-fixture.ts). Never masks, never
 * judges — positional volatile masking is runner-side.
 */
import * as readline from "node:readline";
import { executeSchemaDomainScenario } from "../../../tools/schema-domain-fixture.ts";

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as { id: string; op: string; input: never };
  let resp: unknown;
  try {
    if (req.op !== "schema-domain-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeSchemaDomainScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "schema-domain-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
