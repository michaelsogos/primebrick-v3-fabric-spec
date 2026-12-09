/**
 * extract-ext-json — FIRST extraction tool of the fabric-spec program.
 * Runs the REAL reference codec (primebrick-v3-core/src/ext-json.ts) and
 * captures its behavior as language-neutral golden vectors.
 *
 * Value descriptors are tagged because JSON itself cannot carry bigint:
 *   {"k":"bigint","v":"9007199254740993"}  — decimal digit string, exact
 *   {"k":"number","v":1.5}                 — IEEE754 double
 *   {"k":"string","v":"..."}  {"k":"bool","v":true}  {"k":"null"}
 *   {"k":"array","v":[...]}  {"k":"object","v":{key:desc,...}}
 * Negative vectors record the expected error class string.
 */
import { extJsonParse, extJsonStringify } from "../../primebrick-v3-core/src/ext-json.ts";
import { writeFileSync } from "node:fs";

type Desc =
  | { k: "bigint"; v: string } | { k: "number"; v: number }
  | { k: "string"; v: string } | { k: "bool"; v: boolean } | { k: "null" }
  | { k: "array"; v: Desc[] } | { k: "object"; v: Record<string, Desc> };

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

interface SerCase { id: string; value: unknown }
interface DesCase { id: string; wire: string }
interface NegCase { id: string; wire: string }

// escape-exact construction — NEVER hand-write nested escapes in source:
// transport layers eat backslashes; build the bytes programmatically instead.
const escValue = 'a' + String.fromCharCode(34) + 'b' + String.fromCharCode(92) + 'c' + String.fromCharCode(10) + 'd' + String.fromCharCode(9) + 'e';
const escWire = '{"v":' + JSON.stringify('a' + String.fromCharCode(34) + 'b' + String.fromCharCode(92) + 'c' + String.fromCharCode(10) + 'd') + '}';

// ── SER cases: JS value → wire bytes ──────────────────────────────────────
const serCases: SerCase[] = [
  { id: "ser/int-small", value: { v: 42 } },
  { id: "ser/int-negative", value: { v: -7 } },
  { id: "ser/int-zero", value: { v: 0 } },
  { id: "ser/bigint-safe-max", value: { v: BigInt("9007199254740991") } },   // 2^53-1
  { id: "ser/bigint-over-safe", value: { v: BigInt("9007199254740993") } },  // 2^53+1
  { id: "ser/bigint-huge", value: { v: BigInt("123456789012345678901234567890") } },
  { id: "ser/bigint-negative-huge", value: { v: BigInt("-123456789012345678901234567890") } },
  { id: "ser/float-simple", value: { v: 1.5 } },
  { id: "ser/float-negative", value: { v: -0.25 } },
  { id: "ser/string-unicode", value: { v: "città € ✓ " } },
  { id: "ser/string-escapes", value: { v: escValue } },
  { id: "ser/null", value: { v: null } },
  { id: "ser/bool-true", value: { v: true } },
  { id: "ser/bool-false", value: { v: false } },
  { id: "ser/array-mixed", value: { v: [1, 2n, 1.5, "x", null, true] } },
  { id: "ser/nested-deep", value: { a: { b: { c: { d: [1n, { e: 2.5 }] } } } } },
  { id: "ser/key-order-preserved", value: { z: 1, a: 2, m: 3 } },
  { id: "ser/bigint-in-nested-array", value: { items: [{ id: 9007199254740993n, n: "x" }] } },
  { id: "ser/empty-object", value: {} },
  { id: "ser/empty-array", value: { v: [] } },
];

// ── DES cases: wire bytes → value descriptors ─────────────────────────────
const desCases: DesCase[] = [
  { id: "des/int-small", wire: `{"v":42}` },
  { id: "des/int-becomes-bigint", wire: `{"v":42}` },           // ALL ints → bigint
  { id: "des/float-stays-number", wire: `{"v":1.5}` },
  { id: "des/e-notation-int-becomes-bigint", wire: `{"v":1e3}` }, // 1e3 → 1000n per contract
  { id: "des/decimal-point-int-becomes-bigint", wire: `{"v":1.0}` }, // 1.0 → 1n per contract
  { id: "des/huge-int-exact", wire: `{"v":123456789012345678901234567890}` },
  { id: "des/over-safe-exact", wire: `{"v":9007199254740993}` },
  { id: "des/negative-int", wire: `{"v":-42}` },
  { id: "des/rfc7807-status-stays-number", wire: `{"type":"about:blank","title":"T","detail":"D","status":400}` },
  { id: "des/status-elsewhere-stays-bigint", wire: `{"status":400}` }, // exception is shape-scoped
  { id: "des/nested-bigint", wire: `{"a":{"b":[{"c":9007199254740993}]}}` },
  { id: "des/unicode-string", wire: `{"v":"città € "}` },
  { id: "des/escaped-chars", wire: escWire },
  { id: "des/null-and-bools", wire: `{"a":null,"b":true,"c":false}` },
  { id: "des/array-order", wire: `{"v":[1,2,3]}` },
];

// ── NEG cases: wire bytes that MUST throw ─────────────────────────────────
const negCases: NegCase[] = [
  { id: "neg/duplicate-key", wire: `{"a":1,"a":2}` },
  { id: "neg/duplicate-key-nested", wire: `{"x":{"a":1,"a":2}}` },
  { id: "neg/trailing-comma-object", wire: `{"a":1,}` },
  { id: "neg/trailing-comma-array", wire: `[1,2,]` },
  { id: "neg/unterminated-string", wire: `{"a":"abc}` },
  { id: "neg/unexpected-end", wire: `{"a":` },
  { id: "neg/single-quotes", wire: `{'a':1}` },
  { id: "neg/leading-zero", wire: `{"v":01}` },
  { id: "neg/bare-identifier", wire: `{"v":undefined}` },
  { id: "neg/empty-input", wire: `` },
];

interface VecOut {
  surface: "ext-json"; version: 1; generated_by: string; generated_at: string;
  ser: { id: string; input: Desc; wire: string }[];
  des: { id: string; wire: string; expect: Desc }[];
  neg: { id: string; wire: string; error_prefix: string }[];
}

const out: VecOut = {
  surface: "ext-json", version: 1,
  generated_by: "extract-ext-json.ts running primebrick-v3-core/src/ext-json.ts (reference implementation)",
  generated_at: new Date().toISOString(),
  ser: [], des: [], neg: [],
};

const failures: string[] = [];

for (const c of serCases) {
  const wire = extJsonStringify(c.value);
  out.ser.push({ id: c.id, input: describe(c.value), wire });
  // self-check: roundtrip must come back through describe() consistently
  const back = extJsonParse(wire);
  if (extJsonStringify(back) !== wire) failures.push(`${c.id}: roundtrip unstable ${wire} -> ${extJsonStringify(back)}`);
}

for (const c of desCases) {
  const val = extJsonParse(c.wire);
  out.des.push({ id: c.id, wire: c.wire, expect: describe(val) });
}

for (const c of negCases) {
  let threw = false, msg = "";
  try { extJsonParse(c.wire); } catch (e) { threw = true; msg = String(e); }
  if (!threw) failures.push(`${c.id}: expected throw but parsed OK`);
  else out.neg.push({ id: c.id, wire: c.wire, error_prefix: msg.slice(0, 60) });
}

const dest = new URL("../golden/ext-json/vectors.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log(`ser=${out.ser.length} des=${out.des.length} neg=${out.neg.length} failures=${failures.length}`);
for (const f of failures) console.log("FAIL", f);
process.exit(failures.length ? 1 : 0);
