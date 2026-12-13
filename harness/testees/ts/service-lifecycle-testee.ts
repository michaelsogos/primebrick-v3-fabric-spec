/**
 * service-lifecycle-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL ServiceRegistrar via the shared fixture path
 * (tools/service-lifecycle-fixture.ts — the SAME module the extractor uses).
 * Reports raw captured outcomes — never masks, never judges.
 *
 * PROTOCOL HYGIENE: sdk lifecycle logger suppressed through its own
 * legitimate control — level "error" (error/warn go to stderr by
 * construction; stdout stays pristine for the protocol).
 */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeLifecycleScenario } = await import("../../../tools/service-lifecycle-fixture.ts");

interface Req {
  id: string;
  op: "service-lifecycle-run";
  input: Parameters<typeof executeLifecycleScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "service-lifecycle-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeLifecycleScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "service-lifecycle-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
