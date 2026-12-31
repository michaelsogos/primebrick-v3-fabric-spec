# canonical-json — the canonical serialization contract

> Version 0.1.0 — arch-module-certification wave-4 closeout. The stable
> byte serialization every platform signature is computed over: migration
> manifests, brick enrollment proofs, runtime certificates, service
> payload proofs. Byte-exactness across languages is the entire contract:
> one divergent byte and every cross-language verification fails silently.

## Scope

This chapter pins the canonical serialization of a JSON-domain value into
its single canonical byte string. The reference implementation is
`primebrick-dal-v3 migrations/manifest.ts canonicalJson` — born for the
migration manifest signatures, load-bearing for the whole certification
chain. Implementations are measured against `golden/canonical-json/vectors.json`,
never against another implementation.

Out of scope: values outside the JSON domain (undefined, functions,
non-string object keys — implementations fail closed on those, the
behavior is not contractual), the envelope formats that carry the
signatures (brick-certification chapter).

## Rules

### 1. Scalars

| input | canonical |
|---|---|
| null | `null` |
| true / false | `true` / `false` |
| integer | decimal digits, minus sign when negative — never padding, never exponent |
| string | quoted, escaped per rule 4 |

Python note: python has one unbounded integer type. The TypeScript domain
distinguishes number from bigint — **the same integer emits identical
bytes in either type** (integer-type-agnostic by construction). This is
load-bearing: a payload signed before crossing the ext-json wire boundary
(where every integer revives as bigint in TypeScript) verifies identically
after it. Python gets the coherence for free; TypeScript implementations
must never type-discriminate integers.

### 2. Numbers with a fractional representation (float)

Floats format with **ECMAScript Number→String semantics**, never the host
language's default formatting (python `repr`/`json.dumps` diverge):

- integer-valued floats **lose the fraction**: `5.0` → `5`
- decimal notation when `-6 < n <= 21` (n = decimal exponent position):
  `0.000001` → `0.000001` (python writes `1e-06` — non-conformant),
  `1e20` → `100000000000000000000`
- exponent notation outside: `1e-7` → `1e-7` (never `1e-07` — the exponent
  is never zero-padded, the sign always present), `1e21` → `1e+21`
- the significant digits are the **shortest round-trip sequence** — both
  ECMAScript and python produce the same digits by construction of their
  algorithms; only the formatting differs, and the formatting is what this
  contract pins
- `NaN` and `Infinity` emit `null` (JSON.stringify semantics); negative
  zero emits `0`

### 3. Object keys — UTF-16 code unit order, recursive

Object keys sort in **UTF-16 code unit order** — javascript `sort()`
semantics, NOT unicode codepoint order (python `sorted()` default). The
orders diverge on astral-plane keys: a key whose first UTF-16 unit is a
high surrogate (0xD800–0xDFFF) sorts BEFORE basic-multilingual-plane
characters above 0xDFFF, while in codepoint order every astral character
sorts after all BMP characters. The vector `order/astral-vs-high-bmp`
pins the divergence — it is contractual because signatures live or die
on byte identity.

The portable implementation trick: encode the key as UTF-16BE bytes and
compare bytes — big-endian byte order preserves code-unit magnitude
ordering byte-wise.

Arrays are NEVER sorted — insertion order is significant.

### 4. String escaping — JSON.stringify (ECMA) semantics

- escape ONLY `"` `\` and control characters below 0x20
- shorthand escapes where they exist: `\b` `\t` `\n` `\f` `\r`; `\u00XX`
  (lowercase hex) for the other control characters
- non-ASCII output stays RAW (UTF-8 when encoded to bytes) — never
  `\uXXXX`-escaped (python `json.dumps` default `ensure_ascii=True` is
  non-conformant)
- the forward slash is never escaped

### 5. Separators and whitespace

No whitespace anywhere: objects emit `{"k":v,"k2":v2}`, arrays `[a,b,c]`
— no spaces after colons or commas, ever. Empty object `{}` and empty
array `[]` emit as-is.

## Non-vacuity

The corpus includes scrambled input objects whose canonical output must
be sorted (proving sorting happened), the integer-type coherence pair
(proving type-agnosticism), the astral-key divergence case (proving
UTF-16 ordering), and the float formatting edges (proving ECMA
semantics). A conformance run that passes everything while violating any
of these is a broken testee, not a conforming implementation.
