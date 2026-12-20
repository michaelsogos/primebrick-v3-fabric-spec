/**
 * write-modes-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL Dal gateway write path AND the real entityService composition. Per
 * testee-protocol.md write-modes-run op: execute the declared scenario
 * against live PG via the shared fixture path (tools/write-modes-fixture.ts
 * — the SAME module the extractor uses), report the raw captured outcome —
 * never mask, never judge (positional volatile masking is runner-side).
 */
import * as readline from "node:readline";
import { executeWriteModeScenario, makePool, type WriteModeScenario } from "../../../tools/write-modes-fixture.ts";

interface Req {
  id: string;
  op: "write-modes-run";
  input: WriteModeScenario;
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "write-modes-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeWriteModeScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "write-modes-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
