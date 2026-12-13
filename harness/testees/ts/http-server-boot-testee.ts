/**
 * http-server-boot-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL createHttpServer via the shared fixture path
 * (tools/http-server-boot-fixture.ts — the SAME module the extractor uses).
 * Reports raw wire captures — never masks, never judges.
 *
 * PROTOCOL HYGIENE: sdk lifecycle logger suppressed through its own
 * legitimate control — error/warn go to stderr by construction; stdout
 * stays pristine for the protocol.
 */
import * as readline from "node:readline";

const { setLogOptions } = await import("../../../../primebrick-v3-sdk/dist/lifecycle/logger.js");
setLogOptions({ level: "error" });

const { executeHttpScenario } = await import("../../../tools/http-server-boot-fixture.ts");

interface Req {
  id: string;
  op: "http-server-boot-run";
  input: Parameters<typeof executeHttpScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "http-server-boot-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeHttpScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "http-server-boot-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
