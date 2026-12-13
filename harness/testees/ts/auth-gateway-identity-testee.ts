/**
 * auth-gateway-identity-testee (TS reference) — thin stdin/stdout adapter
 * over the REAL auth units via the shared fixture path
 * (tools/auth-gateway-identity-fixture.ts — the SAME module the extractor
 * uses). Reports raw outcomes — never masks, never judges.
 */
import * as readline from "node:readline";

const { executeAuthScenario } = await import("../../../tools/auth-gateway-identity-fixture.ts");

interface Req {
  id: string;
  op: "auth-gateway-identity-run";
  input: Parameters<typeof executeAuthScenario>[0];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "auth-gateway-identity-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeAuthScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "auth-gateway-identity-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
