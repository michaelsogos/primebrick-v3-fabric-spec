/**
 * http-provenance-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL signing/verification/sealing units via the shared fixture path
 * (tools/http-provenance-fixture.ts — the SAME module the extractor uses).
 * Reports raw outcomes — never masks, never judges.
 */
import * as readline from "node:readline";

const { executeProvenanceScenario } = await import("../../../tools/http-provenance-fixture.ts");

interface Req {
  id: string;
  op: "http-provenance-run";
  input: Parameters<typeof executeProvenanceScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "http-provenance-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeProvenanceScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "http-provenance-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
