/**
 * schema-ddl-generation-testee (TS reference) — thin stdin/stdout adapter.
 * Emits through the shared fixture — never judges, only executes.
 */
import * as readline from "node:readline";
import { emitPatchFromDecls, type DdlScenarioInput } from "../../../tools/schema-ddl-generation-fixture.ts";

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as { id: string; op: string; input: DdlScenarioInput };
  let resp: unknown;
  try {
    if (req.op !== "schema-ddl-generation-run") throw new Error(`unknown op ${req.op}`);
    resp = { id: req.id, ok: true, output: { k: "schema-ddl-generation-outcome", v: emitPatchFromDecls(req.input) } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
