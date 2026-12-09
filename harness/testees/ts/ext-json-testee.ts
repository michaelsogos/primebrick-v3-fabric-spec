/**
 * ext-json-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * reference codec. Per testee-protocol.md: materialize descriptors,
 * delegate serialization/parsing to the implementation under test, report
 * outcomes verbatim. Zero judgment here — the runner alone decides.
 */
import { extJsonParse, extJsonStringify } from "../../../../primebrick-v3-core/src/ext-json.ts";
import * as readline from "node:readline";

type Desc =
  | { k: "bigint"; v: string } | { k: "number"; v: number }
  | { k: "string"; v: string } | { k: "bool"; v: boolean } | { k: "null" }
  | { k: "array"; v: Desc[] } | { k: "object"; v: Record<string, Desc> };

function materialize(d: Desc): unknown {
  switch (d.k) {
    case "bigint": return BigInt(d.v);
    case "number": return d.v;
    case "string": return d.v;
    case "bool": return d.v;
    case "null": return null;
    case "array": return d.v.map(materialize);
    case "object": {
      const o: Record<string, unknown> = {};
      for (const key of Object.keys(d.v)) o[key] = materialize(d.v[key]);
      return o;
    }
  }
}

function describe(x: unknown): Desc {
  if (x === null) return { k: "null" };
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (typeof x === "number") return { k: "number", v: x };
  if (typeof x === "string") return { k: "string", v: x };
  if (typeof x === "boolean") return { k: "bool", v: x };
  if (Array.isArray(x)) return { k: "array", v: x.map(describe) };
  const o: Record<string, Desc> = {};
  for (const key of Object.keys(x as object)) o[key] = describe((x as never)[key]);
  return { k: "object", v: o };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as { id: string; op: "ser" | "des"; input: never };
  let resp: unknown;
  try {
    if (req.op === "ser") {
      const wire = extJsonStringify(materialize(req.input));
      resp = { id: req.id, ok: true, output: { k: "wire", v: wire } };
    } else {
      const value = extJsonParse((req.input as { v: string }).v);
      resp = { id: req.id, ok: true, output: describe(value) };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
