/** route-auth-rbac-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL makeRpcRouter user-chain via the shared fixture path
 * (tools/route-auth-rbac-fixture.ts — the SAME module the extractor uses).
 * Never masks, never judges. */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeChainScenario } = await import("../../../tools/route-auth-rbac-fixture.ts");

interface Req {
  id: string;
  op: "route-auth-rbac-run";
  input: Parameters<typeof executeChainScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "route-auth-rbac-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeChainScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "route-auth-rbac-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
