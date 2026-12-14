/** logger-format TS testee — thin adapter over the shared fixture. */
import * as readline from "node:readline";
const { executeLoggerCase } = await import("../../../tools/logger-format-fixture.ts");
const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line);
  let resp;
  try {
    if (req.op !== "logger-format-run") throw new Error(`unknown op ${req.op}`);
    resp = { id: req.id, ok: true, output: { k: "logger-format-outcome", v: executeLoggerCase(req.input) } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String((e as Error).message ?? e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
