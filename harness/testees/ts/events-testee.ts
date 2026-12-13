/**
 * events-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * entityService write path + NATS event port. Per testee-protocol.md
 * events-run op: execute the declared scenario against live PG+NATS via
 * the shared fixture path (tools/events-fixture.ts — the SAME module the
 * extractor uses), report the raw captured outcome — never mask, never
 * judge (positional volatile masking is runner-side).
 *
 * PROTOCOL HYGIENE: the sdk lifecycle logger writes info/done records to
 * stdout — fatal for a JSON-lines protocol channel. Suppressed through the
 * logger's own legitimate control: level "error" (error/warn already go to
 * stderr by construction — stdout stays pristine for the protocol).
 */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeEventsScenario } = await import("../../../tools/events-fixture.ts");
const { makePool } = await import("../../../tools/write-fixture.ts");

interface Req {
  id: string;
  op: "events-run";
  input: Parameters<typeof executeEventsScenario>[1];
}

const pool = makePool();
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "events-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeEventsScenario(pool, req.input);
    resp = { id: req.id, ok: true, output: { k: "events-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
