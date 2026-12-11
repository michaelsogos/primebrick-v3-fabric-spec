# Divergence chapter — timestamps and timezones

## The contract

`timestamptz` values normalize to **UTC instants** in the type-mapping
surface. Evidence: `driver/timestamptz-zone` — wire text
`2025-03-15 10:30:00+02` materializes as the `instant` descriptor
`2025-03-15T08:30:00.000Z`: milliseconds precision, `Z` suffix, UTC always.
The extraction environment pins `TZ=Europe/Rome` to make zone handling
deterministic and visible (golden invariants), and the type-mapping corpus
carries the `tz` field explicitly per case.

## Where languages diverge

### Python — naive vs aware datetime is a fork in the type itself

Python `datetime` comes in two flavors — naive (no tzinfo) and aware —
and psycopg's default mapping depends on the column type AND connection
configuration. Traps:

- **Naive-datetime contamination**: a timestamptz that arrives naive gets
  interpreted in the server or local zone — silently wrong instants.
- **Milliseconds precision**: the contract instant carries exactly three
  fractional digits. `datetime.isoformat()` emits microseconds (6 digits)
  when nonzero — the port MUST truncate/format to milliseconds exactly,
  never round, never emit the platform default.
- `timespec` arguments and the `Z` suffix need manual formatting —
  `isoformat()` emits `+00:00`, not `Z`, by default.

### C# — DateTime vs DateTimeOffset kind confusion

- `DateTime` carries a `Kind` (Utc/Local/Unspecified) that is easily lost
  through Npgsql mappings and LINQ transformations; an Unspecified value
  serialized downstream produces zone-shifted or ambiguous instants.
- `DateTimeOffset` is the honest representation, but formatting must be
  pinned: round-trip format emits 7 fractional digits and `+00:00` — the
  contract wants exactly milliseconds and `Z`.
- A conforming port MUST format instants explicitly
  (`yyyy-MM-ddTHH:mm:ss.fffZ` in UTC) — never rely on default or
  culture-influenced formatting (culture is another silent divergence:
  the invariant culture is mandatory everywhere).

## What a port MUST do

1. Represent timestamptz values as UTC-aware instants end-to-end — aware
   datetime in Python, DateTimeOffset (or Utc-kind DateTime) in C#.
2. Emit the contract instant shape exactly: UTC, millisecond precision
   (three digits), `Z` suffix — explicit formatting, never platform
   defaults.
3. Never let a naive/unspecified timestamp cross a boundary; treat zone
   loss as a conformance defect even when the numeric value looks close.
4. Pin TZ-sensitive test scaffolding the way the reference extraction does
   — zone behavior is input, not noise.
