/** rpc-route-dispatch-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL makeRpcRouter+createHttpServer via the shared fixture path
 * (tools/rpc-route-dispatch-fixture.ts — the SAME module the extractor uses).
 * Never masks, never judges. */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeDispatchScenario } = await import("../../../tools/rpc-route-dispatch-fixture.ts");

interface Req {
  id: string;
  op: "rpc-route-dispatch-run";
  input: Parameters<typeof executeDispatchScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "rpc-route-dispatch-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeDispatchScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "rpc-route-dispatch-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
