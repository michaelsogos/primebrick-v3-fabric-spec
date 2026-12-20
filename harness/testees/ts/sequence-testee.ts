/**
 * sequence-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * Dal gateway write path with the production-shape sequence builtin tables.
 * Per testee-protocol.md sequence-run op: execute the declared scenario
 * against live PG via the shared fixture path (tools/sequence-fixture.ts —
 * the SAME module the extractor uses), report the raw captured outcome —
 * never mask, never judge (positional volatile masking is runner-side).
 */
import * as readline from "node:readline";
import { executeSequenceScenario, makePool, type SequenceScenario } from "../../../tools/sequence-fixture.ts";

interface Req {
  id: string;
  op: "sequence-run";
  input: SequenceScenario;
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "sequence-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeSequenceScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "sequence-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
