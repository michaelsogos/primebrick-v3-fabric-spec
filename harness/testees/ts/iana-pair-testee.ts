/**
 * iana-pair-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL validation stack. Per testee-protocol.md iana-pair-run op:
 * execute the declared scenario via the shared fixture path
 * (tools/iana-pair-fixture.ts — the SAME module the extractor uses),
 * report the raw captured outcome — never mask, never judge.
 */
import * as readline from "node:readline";
import { executeIanaPairScenario, type IanaPairScenario } from "../../../tools/iana-pair-fixture.ts";

interface Req {
  id: string;
  op: "iana-pair-run";
  input: IanaPairScenario;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "iana-pair-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeIanaPairScenario(req.input);
    resp = { id: req.id, ok: true, output: { k: "iana-pair-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
