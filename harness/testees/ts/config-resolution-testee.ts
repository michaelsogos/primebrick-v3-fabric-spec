/**
 * config-resolution-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL config units via the shared fixture path
 * (tools/config-resolution-fixture.ts — the SAME module the extractor uses).
 * Reports raw captured outcomes — never masks, never judges.
 *
 * PROTOCOL HYGIENE: sdk lifecycle logger suppressed through its own
 * legitimate control — level "error" (error/warn go to stderr by
 * construction; stdout stays pristine for the protocol).
 */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeConfigScenario } = await import("../../../tools/config-resolution-fixture.ts");

interface Req {
  id: string;
  op: "config-resolution-run";
  input: Parameters<typeof executeConfigScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "config-resolution-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeConfigScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "config-resolution-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
