/**
 * migrations-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * migration engine. Per testee-protocol.md migrations-run op: execute the
 * declared scenario against live PG via the shared fixture path
 * (tools/migrations-fixture.ts — the SAME module the extractor uses), report
 * the raw captured outcome — never mask, never judge (the <dbmeta-dir> mask
 * is runner-side per golden-format §6.7).
 */
import * as readline from "node:readline";
import { executeScenario, makePool, type Scenario } from "../../../tools/migrations-fixture.ts";

interface Req {
  id: string;
  op: "migrations-run";
  input: Scenario;
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "migrations-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "migration-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
