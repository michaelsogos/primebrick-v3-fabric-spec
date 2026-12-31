/**
 * extract-canonical-json — golden vectors for the canonical JSON byte
 * contract (arch-module-certification wave-4 closeout §12): the stable
 * serialization every platform signature is computed over.
 *
 * The reference is dal-pg migrations/manifest.ts canonicalJson — born for
 * the migration manifest signatures, load-bearing for the entire wave-3/4
 * certification chain. The contract pins byte-exactly:
 *   - object keys sorted recursively in JAVASCRIPT order (UTF-16 code
 *     units — NOT unicode code points: they diverge on astral-plane keys,
 *     and the divergence is contractual because signatures live or die
 *     on byte identity)
 *   - bigint serializes as decimal digits — identical output to the same
 *     integer as a number: integer-type-agnostic by construction, so a
 *     payload signed before the ext-json wire boundary (where every
 *     integer revives as bigint) verifies identically after it
 *   - strings escaped with JSON.stringify semantics (ECMA), never python
 *     json.dumps semantics (ensure_ascii diverges on non-ASCII)
 *   - numbers formatted with ECMAScript Number→String semantics — the
 *     sharpest divergence surface: 5.0 serializes as "5" (no fraction),
 *     1e-7 as "1e-7" (python: "1e-07"), 0.000001 as "0.000001" (python:
 *     "1e-06"), exponent notation below 1e-6 and at/above 1e21
 *
 * Input encoding in vectors: JSON tree where bigint leaves are tagged
 * {"k":"bigint","v":"<decimal digits>"} — the repo-wide descriptor
 * convention. Testees materialize the value (bigint in JS, plain int in
 * python — python has one unbounded integer type, the coherence is free)
 * and emit the canonical string; judgment stays in the harness.
 *
 * ANTI-VACUITY ANCHORS — extraction FAILS unless:
 *   - a deliberately scrambled input object produces sorted output
 *   - the same integer as number and as bigint produce byte-identical output
 *   - the astral-key ordering case produces the UTF-16 order (measured,
 *     not assumed)
 *   - integer-valued floats lose the fraction (5.0 → "5")
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { canonicalJson } from "../../primebrick-dal-v3/src/migrations/manifest.ts";

const failures: string[] = [];

interface Vec {
  id: string;
  input: unknown;
  canonical: string;
}
const vectors: Vec[] = [];
function vec(id: string, input: unknown, encoded?: unknown) {
  const canonical = canonicalJson(input);
  if (typeof canonical !== "string") {
    failures.push(`${id}: canonicalJson did not return a string`);
    return;
  }
  vectors.push({ id, input: encoded !== undefined ? encoded : input, canonical });
}

// ── 1. scalars ────────────────────────────────────────────────────────────
vec("scalar/null", null);
vec("scalar/true", true);
vec("scalar/false", false);
vec("scalar/zero", 0);
vec("scalar/positive-int", 42);
vec("scalar/negative-int", -17);
vec("scalar/empty-string", "");
vec("scalar/simple-string", "primebrick");
vec("scalar/unicode-bmp", "città € é");
vec("scalar/unicode-astral", `emoji ${String.fromCodePoint(0x1f600)} astral`);
vec("scalar/escape-quote", 'say "hello"');
vec("scalar/escape-backslash", "back\\slash");
vec("scalar/escape-newline", "line1\nline2");
vec("scalar/escape-tab", "a\tb");
vec("scalar/escape-control", `unit${String.fromCharCode(0x1f)}separator`);
vec("scalar/empty-array", []);
vec("scalar/empty-object", {});

// ── 2. numbers — the ECMA formatting contract ─────────────────────────────
// floatness is TAGGED ({"k":"float","v":"<decimal>"}): JS has one number
// type and would silently serialize the tag away — but python distinguishes
// int from float, and the conformance divergence lives exactly there
// (python json.dumps(5.0) writes "5.0", ECMA writes "5").
vec("number/integer-valued-float", 5.0, { k: "float", v: "5" }); // → "5" — no fraction in ECMA
vec("number/fraction", 0.1, { k: "float", v: "0.1" });
vec("number/fraction-long", 3.141592653589793, { k: "float", v: "3.141592653589793" });
vec("number/small-negative", -0.5, { k: "float", v: "-0.5" });
vec("number/exp-positive-large", 1e21, { k: "float", v: "1e+21" }); // → "1e+21"
vec("number/below-exp-threshold", 1e20, { k: "float", v: "1e+20" }); // → "100000000000000000000" decimal notation
vec("number/exp-negative-edge", 1e-7, { k: "float", v: "1e-7" }); // → "1e-7" — python writes "1e-07"
vec("number/decimal-edge", 0.000001, { k: "float", v: "0.000001" }); // → "0.000001" — python writes "1e-06"
vec("number/decimal-one-micro-above", 0.0000015, { k: "float", v: "0.0000015" });
vec("number/bigint-small", 42n, { k: "bigint", v: "42" });
vec("number/bigint-huge", 9007199254740993n, { k: "bigint", v: "9007199254740993" });
vec("number/bigint-negative", -123456789012345678n, { k: "bigint", v: "-123456789012345678" });

// ── 3. key ordering — UTF-16 code units, recursive ───────────────────────
vec("order/scrambled-simple", { z: 1, a: 2, m: 3 });
vec("order/case-ordering", { b: 1, B: 2, a: 3, A: 4 }); // uppercase before lowercase in UTF-16
vec("order/numeric-like-keys", { "10": 1, "2": 2, "1": 3 }); // string sort, never numeric
vec("order/unicode-bmp-keys", { zeta: 1, "à la": 2, beta: 3 });
// THE DIVERGENCE CASE: astral key vs high-BMP key. UTF-16 ordering places
// the astral key (first unit a high surrogate 0xD83D) BEFORE the BMP key
// U+F900; codepoint ordering (python sorted()) places U+F900 first.
// escape-exact construction (repo doctrine: char codes, never literals —
// transport layers eat non-ASCII). astral = U+1F600, highBmp = U+F900.
const astralKey = String.fromCodePoint(0x1f600);
const highBmpKey = String.fromCharCode(0xf900);
vec("order/astral-vs-high-bmp", { [astralKey]: 1, [highBmpKey]: 2, z: 3 });
vec("order/nested-recursive", { z: { y: 1, a: 2 }, a: { m: [ { b: 1, a: 2 } ] } });

// ── 4. structures — realistic certification payload shapes ───────────────
vec("structure/array-ordered", [3, 1, 2]); // arrays preserve insertion order — never sorted
vec("structure/mixed-nesting", {
  module_code: "py_boilerplate",
  mesh_generation: 3n,
  endpoints: { health: "/health", nav: [ { code: "x" } ] },
  http_healthy: true,
  checks: {},
  part_of: null,
}, {
  module_code: "py_boilerplate",
  mesh_generation: { k: "bigint", v: "3" },
  endpoints: { health: "/health", nav: [ { code: "x" } ] },
  http_healthy: true,
  checks: {},
  part_of: null,
});
vec("structure/bigint-in-nested-array", { generations: [1n, 2n, 3n] }, { generations: [ { k: "bigint", v: "1" }, { k: "bigint", v: "2" }, { k: "bigint", v: "3" } ] });

// ── anti-vacuity anchors ──────────────────────────────────────────────────
const scrambled = vectors.find((v) => v.id === "order/scrambled-simple")!;
if (!scrambled.canonical.startsWith('{"a":2')) failures.push("ANCHOR: scrambled keys are not sorted in output");
const asNumber = canonicalJson(42);
const asBigint = canonicalJson(42n);
if (asNumber !== asBigint) failures.push(`ANCHOR: integer-type coherence broken — 42 → ${asNumber} vs 42n → ${asBigint}`);
const astral = vectors.find((v) => v.id === "order/astral-vs-high-bmp")!;
// measured expectation: UTF-16 sort places z(0x7A) first, then the astral key
// (surrogate 0xD83D), then U+F900 — python codepoint order would differ
const astralExpect = `{"z":3,"${astralKey}":1,"${highBmpKey}":2}`;
if (astral.canonical !== astralExpect)
  failures.push(`ANCHOR: astral ordering diverges from UTF-16 expectation — got ${astral.canonical}`);
const intFloat = vectors.find((v) => v.id === "number/integer-valued-float")!;
if (intFloat.canonical !== "5") failures.push(`ANCHOR: integer-valued float must lose the fraction — got ${intFloat.canonical}`);
if (vectors.find((v) => v.id === "number/exp-negative-edge")!.canonical !== "1e-7")
  failures.push("ANCHOR: 1e-7 ECMA formatting not reproduced");

if (failures.length > 0) {
  console.error("EXTRACTION REFUSED — anti-vacuity anchors violated:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

const corpus = {
  surface: "canonical-json",
  version: 1,
  generated_by: "extract-canonical-json.ts running primebrick-dal-v3 migrations/manifest canonicalJson (reference implementation)",
  semantics:
    "stable JSON for signatures: object keys sorted recursively in UTF-16 code-unit order (NOT codepoints — they diverge on astral keys); arrays keep insertion order; bigint emits decimal digits identical to the same integer as number (integer-type-agnostic across the ext-json boundary); strings escaped per JSON.stringify (ECMA); numbers formatted per ECMAScript Number→String (5.0→'5', 1e-7→'1e-7', 0.000001→'0.000001')",
  input_encoding: "JSON tree; bigint leaves tagged {\"k\":\"bigint\",\"v\":\"<decimal digits>\"} — materialize as bigint (JS) or plain int (python: one integer type); float leaves tagged {\"k\":\"float\",\"v\":\"<decimal digits or exponent notation>\"} — materialize as float (python) or plain number (JS: one numeric type)",
  output: "the canonical string — byte-exact comparison",
  cases: vectors,
};
const out = "golden/canonical-json/vectors.json";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(corpus, null, 2) + "\n");
console.log(`canonical-json corpus written: ${vectors.length} cases`);
