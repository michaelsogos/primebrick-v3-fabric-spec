/** route-mfa-stepup-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL makeRpcRouter mfa chain via the shared fixture path
 * (tools/route-mfa-stepup-fixture.ts — the SAME module the extractor uses).
 * Never masks, never judges. */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeMfaScenario } = await import("../../../tools/route-mfa-stepup-fixture.ts");

interface Req {
  id: string;
  op: "route-mfa-stepup-run";
  input: Parameters<typeof executeMfaScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "route-mfa-stepup-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeMfaScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "route-mfa-stepup-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
