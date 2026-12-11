# Conformance Test Registry

This directory is the **central canonical naming authority** for conformance
tests — the gRPC model adopted in DR-3: every conformance test has a
centrally-assigned, stable, never-reused canonical name, documented in one
place that every language implementation reads.

## Canonical test names

`test-cases.json` is **machine-generated** by `tools/build-test-registry.ts`
from the golden corpora declared in `spec/manifest.json` — never hand-edited.
Regeneration is byte-identical (oracle property, enforced by
`specs/test-registry.spec.ts`).

A canonical test name is `<surface>/<case-id>` verbatim, where both segments
obey the frozen alphabet of `spec/golden-format.md` §5 (lowercase ASCII,
digits, hyphens; the id itself is `category/case-name`). Examples:

- `ext-json/ser/bigint-huge` — an ext-json serialization vector
- `fabric-crypto/open/seal-simple-payload` — a crypto round-trip counterpart
- `migration-outcomes/tamper/immutable-registered-patch` — a stateful scenario

Rules that make names safe to build on:

1. **Stable forever** — a name never changes meaning; renaming is a breaking
   format change (golden-format §5).
2. **Never reused** — a retired case name is never recycled for a different
   case.
3. **Negative cases are contractual** — names whose id category is `neg`
   mark inputs a conforming implementation MUST reject; `negative: true` in
   the registry. Rejection behavior is as contractual as acceptance.

## Derivation rules (how goldens become canonical tests)

- Vector sections (`ser`, `des`, `neg`, `derive`, `seal`, `driver`,
  `hydrate`, `param`, `wire`, `cases` — per the surface schemas of
  golden-format §6) contribute their case ids verbatim.
- **fabric-crypto seal vectors yield two tests each**: the seal operation
  and its executed round-trip counterpart `open/seal-<name>` — the harness
  executes both directions, so both are canonical.
- **entity-meta is a snapshot surface**: the single canonical test is the
  byte-comparison of the served object, `entity-meta/meta/<entity>`.
- **type-mapping cases are canonical contract tests even though no harness
  op executes them yet** — the registry records the namespace honestly;
  their harness execution is open conformance work, and the compliance
  matrix must never present them as measured.

## failure_list — public and shrinking-only

`failure-lists/<lang>.json` is the public record of canonical tests a
language implementation currently fails. The format:

```json
{
  "language": "py",
  "contract": "public and shrinking-only — …",
  "failures": ["ext-json/des/int64-max", "..."]
}
```

Rules (DR-3):

1. **Public** — the list lives in this repo for everyone to read. A failure
   honestly recorded is a work item; a failure hidden is a lie.
2. **Shrinking-only** — entries may only ever be REMOVED, as conformance
   improves. Adding an entry means a regression or a newly-discovered gap:
   it requires a root decision recorded in the program decision log, never
   a silent edit.
3. **Canonical only** — every entry must be a name registered in
   `test-cases.json`. Phantom failures are format violations.
4. **Empty is honest** — a language with no entries is either fully
   conforming or not yet measured; the compliance matrix distinguishes the
   two states (blank cell = unknown, never assumed green).

Lists are language-owned artifacts: the generator seeds them once when
absent and NEVER overwrites them — regeneration must never erase a
language's honest state.

## divergence chapters — known per-language divergence points

`divergence/` holds the authored analysis chapters every port MUST read
before implementation: the points where Python and C# naturally diverge
from the TypeScript reference behavior, what the contract requires there,
and what a port MUST do. Documented divergence is a choice; undocumented
divergence is a bug.

| chapter | topic |
|---|---|
| `divergence/integers-and-bigint.md` | bigint arbitrary precision, bare-number wire encoding, tagged descriptors |
| `divergence/object-key-order.md` | key order is contract — Python dict ordering vs C# Dictionary |
| `divergence/decimal-and-scale.md` | numeric scale preservation — Python Decimal vs C# 128-bit decimal |
| `divergence/crypto-primitives.md` | AES-256-GCM envelope, ed25519 availability per platform |
| `divergence/pg-driver-error-text.md` | server error text verbatim, per-driver extraction, version pinning |
| `divergence/timestamp-and-timezone.md` | UTC instant normalization, millisecond shape, tz pinning |
| `divergence/recording-client-contract.md` | the recording-backed persistence seam native ports reimplement |
| `divergence/python-runtime-behavior.md` | contextvars, tx-scoping, cache rules, validation single-source |
| `divergence/why-not-industry-default.md` | rationale: bare-number encoding, internal spec format, no AsyncAPI |
