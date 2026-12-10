/** extract-type-mapping — captures the REAL dal conversion functions in-process. */
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { ensureTypeParsers } from "../../primebrick-dal-v3/src/dal/type-parsers.ts";
import { pgValueToJsValue, jsValueToPgParam } from "../../primebrick-dal-v3/src/meta/column-pg-io.ts";
import { Vector } from "../../primebrick-dal-v3/src/types/vector.ts";
import { dec, Decimal } from "../../primebrick-v3-core/src/decimal.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

ensureTypeParsers();
// `timestamp` (without tz) is interpreted in the runtime-local zone by the
// driver. Pin the extraction zone so the captured example is deterministic;
// the case carries the zone explicitly instead of hiding the environmental input.
process.env.TZ = "Europe/Rome";

type Desc = { k: string; v?: unknown };
function describe(x: unknown): Desc {
  if (x === null) return { k: "null" };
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
const hints = (pgType: string) => ({ sqlName: "v", inferredPgType: pgType, pgType });

const driverSpecs: [string, string, number | null, string][] = [
  ["driver/int8-huge","int8",20,"9007199254740993123"],
  ["driver/int4-plain","int4",23,"42"], ["driver/int2-plain","int2",21,"7"],
  ["driver/float8-plain","float8",701,"1.25"], ["driver/float4-plain","float4",700,"1.5"],
  ["driver/numeric-scale","numeric",1700,"12.3400"], ["driver/bool-true","boolean",16,"t"],
  ["driver/text-plain","text",25,"hello"], ["driver/uuid-plain","uuid",2950,"a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"],
  ["driver/date-plain","date",1082,"2025-03-15"], ["driver/time-plain","time",1083,"10:30:00"],
  ["driver/timestamptz-zone","timestamptz",1184,"2025-03-15 10:30:00+02"],
  ["driver/timestamp-plain","timestamp",1114,"2025-03-15 10:30:00"],
  ["driver/jsonb-object","jsonb",3802,'{"a":1}'], ["driver/json-object","json",114,'{"a":1}'],
  ["driver/jsonb-bigint-precision-loss","jsonb",3802,'{"v":9007199254740993}'],
  ["driver/bytea-bytes","bytea",17,"\\x6869"],
  ["driver/vector-raw","vector",null,"[1.5,2.5]"],
  ["driver/text-array","text[]",1009,"{alpha,beta}"],
  ["driver/int8-array","int8[]",1016,"{9007199254740993123,2}"],
  ["driver/numeric-array","numeric[]",1231,"{1.10,900719925474099312345.123}"],
];

const out: Record<string, unknown> = {
  surface: "type-mapping", version: 1,
  generated_by: "extract-type-mapping.ts running primebrick-dal-v3 type-parsers/column-pg-io (reference implementation)",
  driver: [], hydrate: [], param: [], wire: [], neg: [],
};
const failures: string[] = [];
const arr = (name: string) => out[name] as unknown[];

for (const [id, pg_type, oid, wire] of driverSpecs) {
  // Extension-type OIDs (pgvector) are database-assigned; null is the truthful
  // extraction. Parsing still probes the unknown-OID path through a high oid.
  const parser = pg.types.getTypeParser(oid ?? 999999);
  const row: Record<string, unknown> = { id, pg_type, oid, wire, expect: describe(parser(wire)) };
  if (pg_type === "timestamp") row.tz = process.env.TZ;
  arr("driver").push(row);
}

const hydrateSpecs: [string, string, unknown][] = [
  ["hydrate/decimal-scale","numeric","12.3400"],
  ["hydrate/int8-array","bigint[]",["9007199254740993123",2]],
  ["hydrate/numeric-array-decimal","numeric[]",["1.10","900719925474099312345.123"]],
  ["hydrate/instant","timestamptz","2025-03-15T10:30:00.000Z"],
  ["hydrate/vector","vector","[1.5,2.5]"],
];
for (const [id, pg_type, input] of hydrateSpecs)
  arr("hydrate").push({ id, pg_type, input: describe(input), expect: describe(pgValueToJsValue(input, hints(pg_type))) });

const d1 = dec("12.3400");
const paramSpecs: [string, string, unknown][] = [
  ["param/decimal-scale","numeric",d1],
  ["param/numeric-array-decimal","numeric[]",[dec("1.10")]],
  ["param/int8-array-bigint","bigint[]",[9007199254740993123n,2n]],
  ["param/vector-literal","vector",Vector.fromNumbers([1.5,2.5])],
  ["param/jsonb-bigint-coercion","jsonb",{v:9007199254740993123n}],
];
for (const [id, pg_type, input] of paramSpecs)
  arr("param").push({ id, pg_type, input: describe(input), expect: describe(jsValueToPgParam(input, hints(pg_type))) });

const wireSpecs: [string, unknown, unknown][] = [
  ["wire/decimal-self-describing", d1, JSON.parse(JSON.stringify(d1))],
  ["wire/vector-erased-array", Vector.fromNumbers([1.5,2.5]), JSON.parse(JSON.stringify(Vector.fromNumbers([1.5,2.5])))],
  ["wire/bytea-degraded-object", new Uint8Array([104,105]), JSON.parse(JSON.stringify(new Uint8Array([104,105])))],
  ["wire/string-collision-not-decimal", "12.3400d", "12.3400d"],
];
for (const [id, input, wire] of wireSpecs)
  arr("wire").push({ id, input: describe(input), expect: describe(wire) });

for (const [id, input] of [["neg/decimal-nan","NaN"],["neg/decimal-infinity","Infinity"]] as const) {
  try { dec(input); failures.push(`${id}: expected rejection`); }
  catch (e) { arr("neg").push({ id, input, error_prefix: String(e).slice(0, 60) }); }
}

const dest = new URL("../golden/type-mapping/vectors.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log(`driver=${arr("driver").length} hydrate=${arr("hydrate").length} param=${arr("param").length} wire=${arr("wire").length} neg=${arr("neg").length} failures=${failures.length}`);
process.exit(failures.length ? 1 : 0);
