/**
 * entity-meta-derivation-testee (TS reference) — thin stdin/stdout adapter.
 * Derives meta through the shared fixture — never judges, only executes.
 */
import * as readline from "node:readline";
import { deriveOutcomeFromDeclDoc, type EntityDeclDoc } from "../../../tools/entity-meta-derivation-fixture.ts";

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as { id: string; op: string; input: { decl: EntityDeclDoc } };
  let resp: unknown;
  try {
    if (req.op !== "entity-meta-derivation-run") throw new Error(`unknown op ${req.op}`);
    resp = { id: req.id, ok: true, output: { k: "entity-meta-derivation-outcome", v: deriveOutcomeFromDeclDoc(req.input.decl) } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
