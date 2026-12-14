/** route-apikey-auth-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL makeRpcRouter api_key chain via the shared fixture path
 * (tools/route-apikey-auth-fixture.ts — the SAME module the extractor uses).
 * Never masks, never judges. */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeApiKeyScenario } = await import("../../../tools/route-apikey-auth-fixture.ts");

interface Req {
  id: string;
  op: "route-apikey-auth-run";
  input: Parameters<typeof executeApiKeyScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "route-apikey-auth-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeApiKeyScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "route-apikey-auth-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
