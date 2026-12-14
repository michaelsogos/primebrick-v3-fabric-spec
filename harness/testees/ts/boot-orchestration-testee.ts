/** boot-orchestration TS testee — thin adapter over shared fixture. */
import * as readline from "node:readline";

// PROTOCOL HYGIENE: sdk lifecycle logger suppressed through its own legitimate
// control — error/warn go to stderr by construction, stdout stays pristine.
const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeBootScenario } = await import("../../../tools/boot-orchestration-fixture.ts");
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line);
  let resp;
  try {
    if (req.op !== "boot-orchestration-run") throw new Error(`unknown op ${req.op}`);
    resp = { id: req.id, ok: true, output: { k: "boot-orchestration-outcome", v: await executeBootScenario(req.input) } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String((e as Error).message ?? e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
