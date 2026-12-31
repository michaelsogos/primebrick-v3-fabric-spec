/**
 * canonical-json-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL reference implementation primebrick-dal-v3 migrations/manifest
 * canonicalJson. Per testee-protocol.md: execute and report, never judge.
 * Op: canonicalize — tagged bigint/float leaves materialize per encoding.
 */
import * as readline from "node:readline";
import { canonicalJson } from "../../../../primebrick-dal-v3/src/migrations/manifest.ts";

interface Req { id: string; op: "canonicalize"; input: { value: unknown } }

function materialize(node: unknown): unknown {
  if (node !== null && typeof node === "object") {
    if (Array.isArray(node)) return node.map(materialize);
    const keys = Object.keys(node as object);
    const rec = node as Record<string, unknown>;
    if (keys.length === 2 && rec.k === "bigint") return BigInt(rec.v as string);
    if (keys.length === 2 && rec.k === "float") return Number(rec.v);
    return Object.fromEntries(keys.map((k) => [k, materialize(rec[k])]));
  }
  return node;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "canonicalize") {
      const canonical = canonicalJson(materialize(req.input.value));
      resp = { id: req.id, ok: true, output: { k: "string", v: canonical } };
    } else {
      resp = { id: req.id, ok: false, error: `unknown op ${req.op}` };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
