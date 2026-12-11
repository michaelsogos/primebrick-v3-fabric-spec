# Divergence chapter — PG driver error text

## The contract

Migration outcomes embed **PostgreSQL server error text verbatim** in
contracted positions. Evidence: `failure/atomic-rollback` in the migration
golden — the engine outcome carries the real server message
`syntax error at or near "THIS"`; registry rows expose the `error` column.
The golden-format §6.7 invariants pin the texts to the documented env major
version (PG 18.x at capture time): error text is behavioral contract, not
noise.

## Where languages diverge

The divergence is in **how each driver surfaces the server error**:

### Python — psycopg / asyncpg split message components

- psycopg3 raises exceptions whose `str()` is close to the server message,
  but diagnostic fields (severity, code, detail, hint) live on structured
  attributes (`diag`). A naive port that stringifies the whole exception
  repr — class name, sqlstate, context — produces text that diverges from
  the contract shape even though the server said exactly the same thing.
- asyncpg error classes prepend their own formatting. The port MUST extract
  the server `message` field specifically, never the exception's decorated
  rendering.

### C# — Npgsql wraps in PostgresException with its own Message layout

`Npgsql.PostgresException.Message` includes severity/prefix decoration in
some paths and the `MessageText` property carries the bare server message.
A conforming port MUST map to the bare server text (`MessageText`-equivalent),
not the assembled exception message — otherwise every failure outcome drifts
byte-visibly.

### Version pinning is cross-cutting

Texts are pinned to PG 18.x: messages are server-authored, so a conforming
environment MUST run the documented major version for conformance execution.
A different server major version legitimately produces different texts —
that is environment drift, not implementation drift, and the conformance
report must never confuse the two.

## What a port MUST do

1. Extract and surface the **bare server message** for error positions —
   driver decoration stripped, server words verbatim.
2. Never paraphrase, translate, or enrich error text that the contract
   captures — even "improvements" are conformance failures.
3. Pin the conformance environment to the documented PG major version
   (18.x) and treat any other version as incomparable evidence.
4. Surface the error in the same outcome positions the golden captures
   (registry `error` column, outcome `failed[].error`) — shape is contract.
