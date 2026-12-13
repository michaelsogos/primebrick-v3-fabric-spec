/**
 * read-testee (TS reference) — thin stdin/stdout adapter over the REAL Dal
 * gateway read path. Per testee-protocol.md read-run op: execute the
 * declared scenario against live PG via the shared fixture path
 * (tools/read-fixture.ts — the SAME module the extractor uses), report the
 * raw captured outcome — never mask, never judge (positional volatile
 * masking is runner-side per golden-format §6.7 analogue).
 */
import * as readline from "node:readline";
import { executeReadScenario, makePool, type ReadScenario } from "../../../tools/read-fixture.ts";

interface Req {
  id: string;
  op: "read-run";
  input: ReadScenario;
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "read-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeReadScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "read-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
