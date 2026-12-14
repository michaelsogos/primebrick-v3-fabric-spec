/** entity-export-engine-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL makeEntityRouter export route via the shared fixture path
 * (tools/entity-export-fixture.ts — the SAME module the extractor uses).
 * Never masks, never judges. */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeExportScenario } = await import("../../../tools/entity-export-fixture.ts");

interface Req {
  id: string;
  op: "entity-export-engine-run";
  input: Parameters<typeof executeExportScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "entity-export-engine-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeExportScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "entity-export-engine-outcome", v: outcome } };
  } catch (err) {
    resp = { id: req.id, ok: false, error: String((err as Error).message ?? err) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
