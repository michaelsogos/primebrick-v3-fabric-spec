/**
 * authoring-parity-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL TS authoring chain: project the census entity meta through the
 * shared fixture path, report the raw projection — never mask, never judge.
 */
import * as readline from "node:readline";
import { executeParityCase } from "../../../tools/authoring-parity-fixture.ts";

interface Req {
  id: string;
  op: "authoring-project";
  input: { entity: string };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "authoring-project") throw new Error(`unknown op ${req.op}`);
    const outcome = await executeParityCase(req.input.entity);
    resp = { id: req.id, ok: true, output: { k: "authoring-projection", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
