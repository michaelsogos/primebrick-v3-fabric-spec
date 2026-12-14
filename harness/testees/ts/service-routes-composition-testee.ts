/** service-routes-composition-testee (TS reference) — thin adapter over the shared fixture. */
import * as readline from "node:readline";
const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });
const { executeServiceRoutesScenario } = await import("../../../tools/service-routes-fixture.ts");
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line);
  let resp: unknown;
  try {
    if (req.op !== "service-routes-composition-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeServiceRoutesScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "service-routes-composition-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
