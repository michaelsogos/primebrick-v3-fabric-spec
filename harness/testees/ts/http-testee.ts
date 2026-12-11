/**
 * http-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * entity CRUD chain. Per testee-protocol.md http-serve op: arrange the
 * recording-backed persistence per input.store, invoke the real chain via
 * the shared fixture path (tools/http-fixture.ts — the SAME module the
 * extractor uses), report the raw wire result — never judge, never alter.
 */
import * as readline from "node:readline";
import { invokeHttp, type HttpInput } from "../../../tools/http-fixture.ts";

interface Req {
  id: string;
  op: "http-serve";
  input: HttpInput;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "http-serve") throw new Error(`unknown op ${req.op}`);
    const result = await invokeHttp(req.input);
    resp = { id: req.id, ok: true, output: { k: "http-response", v: result } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
