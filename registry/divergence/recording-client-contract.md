# Divergence chapter — the recording-client contract

## The contract

The sql-generation and http-crud surfaces are captured against a
**recording-backed persistence seam**, not a live database: the testee
executes real chain logic over a recording client whose responses are
content-truthful per query shape. The contract for native ports is
documented in `harness/testee-protocol.md` (sql-generate + http-serve
sections):

- `RETURNING` queries yield the fixture row;
- pagination count queries — discriminated by the `_total_records` window
  column — yield the count shape (bigint), stripped from entity rows;
- plain SELECT yields the fixture row unless the declared store mode is
  empty (`empty-reads` in the recording patch, `input.store` in http cases);
- write/CTE shapes yield per their structure, never a flat guess.

Two rules are architectural, not incidental: **the testee never judges and
never normalizes** — it executes and reports raw output, while comparison
and volatility masks live runner-side alone; and the recording responder
discriminates by SQL content, never by operation name.

## Where languages diverge

This is not a primitive divergence — every language can implement the seam.
The divergence is **where the seam must live in each stack**, and getting
it wrong silently invalidates every measurement:

### Python

- The natural seam is the DB driver layer (psycopg connection/cursor or the
  asyncpg protocol). SQLAlchemy-style indirection can hide real query
  construction — the recording must capture what the port's REAL repository
  layer emits, or the measurement tests the ORM, not the port.
- Monkeypatching culture is a trap: a patch applied too high (at the
  repository) bypasses the real SQL construction the surface exists to
  measure — the M2.4 lesson in the reference implementation, where the
  repo-decorator seam was insufficient and the driver itself had to be
  patched.

### C#

- The seam is the ADO.NET provider boundary (`DbConnection`/`DbCommand`) or
  the Npgsql data source. Heterogeneous query paths (direct commands vs
  Dapper-style micro-ORM vs interpolation helpers) each need the seam
  below ALL of them — same lesson: patch at the single shared driver
  boundary, never at convenient mid-level APIs.
- Async enumeration patterns make row capture ordering-sensitive — the
  recording must preserve shape exactly regardless of consumption style.

## What a port MUST do

1. Implement the recording seam at the single lowest shared driver
   boundary of the stack — prove it captures every query path (including
   transaction-scoped ones, which bypass higher-level decoration).
2. Reproduce the content-truthful responder exactly: RETURNING → fixture
   row, `_total_records` count shape, empty-reads per declared store state.
3. Arrange the store state per case input (`input.store`) before invoking —
   never skip the arrangement because the responder "mostly works".
4. Report raw transcripts and responses — never judge, never normalize,
   never mask: all comparison and all masks are runner-side alone.
