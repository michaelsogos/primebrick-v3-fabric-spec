# Divergence chapter — integers and bigint

What the contract requires, where each language naturally diverges, and what
a port MUST do. Documented divergence is a choice; undocumented divergence
is a bug (program pattern P10).

## The contract

Ext-JSON deserialization materializes **every integer-valued JSON number
token as a bigint with arbitrary precision** — `spec/ext-json.md` §4.1:
every digit preserved exactly, including values outside the IEEE-754 safe
integer domain. Evidence: `des/over-safe-exact`, `des/huge-int-exact`,
`des/e-notation-int-becomes-bigint` (`1e3` → `1000`).

On the wire, bigint values serialize as a **bare JSON number** — no marker,
no string quoting, no type tag (evidence: `primebrick-v3-core/src/ext-json.ts`
serialization path; the C# plan census `arch-polyglot-csharp-microservices.md:56`
corrected early wrong assumptions on this exact point). The receiving codec
recovers the integer type lexically, never from a marker.

Because JSON itself cannot carry a language-native bigint, golden corpora
encode values as **Tagged Descriptors** (`spec/golden-format.md` §7): the
canonical shape `{"k":"bigint","v":"<decimal digits>"}`. The descriptor is a
harness transport artifact — it never appears on the production wire.

## Where languages diverge

### Python — the natural fit that still bites

Python `int` is arbitrary-precision natively: the bigint contract is a
natural fit and `json.loads` with `parse_int=int` already preserves every
digit. Two real divergence traps remain:

- **Float contamination**: `json.loads` parses `1.0` as `float 1.0`, losing
  the integer-valuedness the contract requires for decimal-point forms
  inside the safe domain. A conforming port MUST implement the lexical
  discrimination of §4.1 itself — token shape decides, never the parsed
  type Python happened to produce.
- **Serialization collapse**: `json.dumps` of a huge int emits the exact
  digits (correct), but any intermediate float conversion (e.g. round-trip
  through `float()` for "numeric convenience") silently truncates beyond
  2^53. The fuzz corpus exists precisely to condemn this: a naive port
  fails `ser/bigint-huge` with visible byte drift.

### C# — the missing primitive

C# has **no arbitrary-precision integer in the type system's numeric
tower**: `long` caps at 64 bits, and `System.Numerics.BigInteger` is a
separate type the standard JSON serializer does not materialize on its own.
This is the sharpest divergence of this chapter:

- `System.Text.Json` parses integer tokens as `long`/`ulong`/`double` —
  never `BigInteger` — and **throws or silently degrades** on tokens beyond
  64 bits depending on configuration. A conforming port MUST register a
  custom converter that materializes integer tokens as `BigInteger` at
  arbitrary length.
- `decimal` is not a substitute: it is a 128-bit floating-scale type with
  ~28-29 significant digits — tokens longer than that lose digits, which
  the contract forbids (see `decimal-and-scale.md`).
- The bare-number serialization direction needs the same custom converter:
  `BigInteger` MUST emit as a bare JSON number token with no quoting.

## What a port MUST do

1. Materialize plain integer lexical tokens as the language's
   arbitrary-precision integer type — `int` in Python, `BigInteger` in C# —
   with exact digit preservation at ANY length.
2. Implement the §4.1 lexical discrimination itself: exponent and
   decimal-point forms become bigint only within the safe integer domain,
   non-integers stay floating-point. Never delegate the decision to the
   platform parser's default typing.
3. Serialize as a bare JSON number — no marker, no quotes.
4. Never use field names, object keys, or caller hints to decide numeric
   typing (§4.2 — no caller-selected typing).
5. Decode Tagged Descriptors ONLY in the harness testee — the codec is a
   harness transport artifact, never production wire shape.
