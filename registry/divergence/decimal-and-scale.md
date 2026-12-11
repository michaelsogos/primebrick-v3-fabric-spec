# Divergence chapter — decimal and scale preservation

## The contract

PostgreSQL `numeric` values carry **scale as part of the value**: `12.3400`
is not the same fact as `12.34` — the trailing zeros are declared precision
and survive the round-trip. Evidence: `driver/numeric-scale` in the
type-mapping golden — the driver wire text `12.3400` materializes as the
string `"12.3400"`, scale intact.

The DAL decimal convention is the `"N.Nd"` encoding declared in
`primebrick-dal-v3/src/meta/entity-decorators.ts` (the C# plan census at
`arch-polyglot-csharp-microservices.md:56` mandates this exact point be
documented pre-port). Golden corpora carry decimal values as tagged
descriptors of kind `decimal` (`spec/golden-format.md` §7).

## Where languages diverge

### Python — Decimal is the natural fit

Python `decimal.Decimal` is arbitrary-precision and **scale-preserving** by
construction: `Decimal("12.3400")` keeps its exponent/significand exactly,
and `str()` reproduces the original scale. The divergence traps are
behavioral reflexes, not missing primitives:

- **`float()` contamination**: any intermediate conversion to float destroys
  both precision and scale irreversibly. A conforming port MUST keep values
  in `Decimal` end-to-end.
- **Normalization reflexes**: `Decimal.normalize()` strips trailing zeros —
  exactness of scale is contractual here, so normalization is a conformance
  violation even though numerically "equal".

### C# — decimal is a different type than the name suggests

C# `decimal` is a **128-bit floating-scale type** with 28-29 significant
digits — not an arbitrary-precision decimal. Its semantics are NOT
equivalent to PostgreSQL `numeric`:

- Precision beyond ~29 digits cannot be represented at all — the type is a
  hard ceiling, while PG numeric is effectively unbounded.
- Scale IS preserved in `decimal` representation in practice (trailing
  zeros survive arithmetic in current runtimes), but this is implementation
  behavior, and the precision ceiling remains the structural divergence.
- A conforming port MUST decide and document its representation for values
  beyond the `decimal` ceiling — the honest strategy is a custom
  arbitrary-precision decimal type or string-carried exactness with
  decimal arithmetic only inside the representable domain. What is NOT
  conforming is silent truncation.

## What a port MUST do

1. Carry numeric/decimal values in a scale-preserving representation
   end-to-end — `Decimal` in Python; in C#, `decimal` inside its domain plus
   a documented exact representation beyond it.
2. Implement the `"N.Nd"` convention exactly as the entity metadata declares
   it — never infer scale from the value, always from the declaration.
3. Never normalize trailing zeros away; never route through binary
   floating point; never let the platform's default numeric type decide.
4. Reproduce the driver wire text exactly — the type-mapping golden
   compares the string form byte-for-byte.
