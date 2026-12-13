/**
 * type-mapping-testee (typescript) — thin stdio adapter over the REAL dal
 * reference implementation (primebrick-dal-v3 type-parsers/column-pg-io),
 * replicating the extraction calls exactly: the oracle measured by the same
 * vectors it produced. Zero judgment here — the runner alone decides.
 */
import * as readline from "node:readline";
import pg from "../../../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { ensureTypeParsers } from "../../../../primebrick-dal-v3/src/dal/type-parsers.ts";
import { pgValueToJsValue, jsValueToPgParam } from "../../../../primebrick-dal-v3/src/meta/column-pg-io.ts";
import { Vector } from "../../../../primebrick-dal-v3/src/types/vector.ts";
import { dec, Decimal } from "../../../../primebrick-v3-core/src/decimal.ts";

ensureTypeParsers();
// timestamp-without-tz is interpreted in the runtime-local zone — pinned at
// extraction time to Europe/Rome; the vectors carry the zone explicitly.
process.env.TZ = "Europe/Rome";

type Desc = { k: string; v?: unknown };

function describe(x: unknown): Desc {
  if (x === null || x === undefined) return { k: "null" };
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (typeof x === "number") return { k: "number", v: x };
  if (typeof x === "string") return { k: "string", v: x };
  if (typeof x === "boolean") return { k: "bool", v: x };
  if (x instanceof Decimal) return { k: "decimal", v: `${x.toString()}d` };
  if (x instanceof Date) return { k: "instant", v: x.toISOString() };
  if (x instanceof Vector) return { k: "vector", v: Array.from(x as Iterable<number>) };
  if (x instanceof Uint8Array) return { k: "bytea", v: Buffer.from(x).toString("base64") };
  if (Array.isArray(x)) return { k: "array", v: x.map(describe) };
  const o: Record<string, Desc> = {};
  for (const key of Object.keys(x as object)) o[key] = describe((x as never)[key]);
  return { k: "object", v: o };
}

function materialize(d: Desc): unknown {
  const v = d.v as never;
  switch (d.k) {
    case "null": return null;
    case "bigint": return BigInt(v as string);
    case "number": case "string": case "bool": return v;
    case "decimal": return dec((v as string).replace(/d$/, ""));
    case "instant": return new Date(v as string);
    case "vector": return Vector.fromNumbers(v as number[]);
    case "bytea": return new Uint8Array(Buffer.from(v as string, "base64"));
    case "array": return (v as Desc[]).map(materialize);
    case "object": {
      const o: Record<string, unknown> = {};
      for (const key of Object.keys(v as object)) o[key] = materialize((v as never)[key]);
      return o;
    }
    default: throw new Error(`unknown descriptor kind ${d.k}`);
  }
}

const hints = (pgType: string) => ({ sqlName: "v", inferredPgType: pgType, pgType });

function handle(input: { section: string; pg_type?: string; oid?: number | null; wire?: string; input?: Desc }): Desc {
  switch (input.section) {
    case "driver": {
      const parser = pg.types.getTypeParser(input.oid ?? 999999);
      return { k: "type-value", v: describe(parser(input.wire)) };
    }
    case "hydrate":
      return { k: "type-value", v: describe(pgValueToJsValue(materialize(input.input!), hints(input.pg_type!))) };
    case "param":
      return { k: "type-value", v: describe(jsValueToPgParam(materialize(input.input!), hints(input.pg_type!))) };
    case "wire": {
      const native = materialize(input.input!);
      return { k: "type-value", v: describe(JSON.parse(JSON.stringify(native))) };
    }
    case "neg": {
      try {
        dec(String(input.input));
        return { k: "type-value", v: { k: "null" } }; // accepted — runner fails it as "expected rejection"
      } catch (e) {
        return { k: "type-error", v: String(e) };
      }
    }
    default:
      throw new Error(`unknown section ${input.section}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  try {
    const output = handle(req.input);
    process.stdout.write(JSON.stringify({ id: req.id, ok: true, output }) + "\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: req.id, ok: false, error: String(e) }) + "\n");
  }
});
