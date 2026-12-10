/**
 * sql-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * reference DAL. Per testee-protocol.md sql-generate op: materialize the
 * tagged-descriptor args, run the operation through the real Repository on
 * the documented recording client, report the raw transcript — never judge,
 * never normalize (the mask rule lives runner-side).
 */
import * as readline from "node:readline";
import {
  captureTranscript, materializeArgs, describe, type Desc,
} from "../../../tools/sql-fixture.ts";

interface Req {
  id: string;
  op: "sql-generate";
  input: { entity: string; operation: string; args: Record<string, Desc> };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "sql-generate") throw new Error(`unknown op ${req.op}`);
    const args = materializeArgs(req.input.args);
    const steps = await captureTranscript(req.input.entity, req.input.operation, args);
    resp = {
      id: req.id,
      ok: true,
      output: {
        k: "sql-transcript",
        v: steps.map((s) => ({ sql: s.sql, params: s.params.map(describe) })),
      },
    };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
