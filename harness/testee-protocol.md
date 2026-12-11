# Testee Protocol v0 — the contract every language testee satisfies

> The conformance harness (one central runner) drives a per-language
> subprocess — the **testee** — over stdin/stdout. The testee is a thin
> adapter over the language's implementation of the surface under test.
> It never decides what is expected: it executes and reports. Judgment
> belongs to the runner alone.

## Transport

- One testee process per surface run, spawned by the runner.
- Batch mode: **JSON Lines** — one request per line on stdin, one response
  per line on stdout. Order is irrelevant; matching is by `id`.
- The testee MUST exit 0 after stdin closes, whatever happened case-wise.
  A crash is itself a conformance signal the runner records.

## Requests

```json
{"id":"ser/int-small","op":"ser","input":{"k":"object","v":{"v":{"k":"number","v":42}}}}
{"id":"des/huge-int-exact","op":"des","input":{"k":"wire","v":"{\"v\":123456789012345678901234567890}"}}
{"id":"neg/duplicate-key","op":"des","input":{"k":"wire","v":"{\"a\":1,\"a\":2}"}}
```

- `op:"ser"` — `input` is a **tagged descriptor**. The testee materializes
  it into native values (a `bigint` descriptor becomes the language's
  arbitrary/64-bit integer type — never a float), serializes with the
  implementation under test, responds with the wire bytes.
- `op:"des"` — `input` is `{"k":"wire","v":"<json text>"}`. The testee
  parses with the implementation under test and responds with the tagged
  descriptor of the resulting value.
- Negative cases are sent as ordinary `des` ops — the testee does not know
  they are expected to fail. It reports outcomes, never expectations.

## Responses

```json
{"id":"ser/int-small","ok":true,"output":{"k":"wire","v":"{\"v\":42}"}}
{"id":"des/huge-int-exact","ok":true,"output":{"k":"object","v":{"v":{"k":"bigint","v":"123456789012345678901234567890"}}}}
{"id":"neg/duplicate-key","ok":false,"error":"SyntaxError: ext-json: duplicate key \"a\" @11"}
```

- ser success: `output` is `{"k":"wire","v":"<exact bytes>"}`.
- des success: `output` is the tagged descriptor of the parsed value,
  object keys in wire order.
- failure (either op): `ok:false` plus `error` — the implementation's own
  error text, verbatim. The runner decides how much of it is contractual.

## Tagged descriptor codec (shared contract, small and additively extensible)

```
{"k":"bigint","v":"9007199254740993"}  — decimal digit string, exact, arbitrary length
{"k":"number","v":1.5}                 — IEEE754 double (the language's float type)
{"k":"string","v":"..."}  {"k":"bool","v":true}  {"k":"null"}
{"k":"array","v":[<desc>,...]}         — order significant
{"k":"object","v":{"key":<desc>,...}}  — insertion order significant (wire order)
{"k":"decimal","v":"12.3400d"}          — exact decimal, self-describing wire string
{"k":"instant","v":"2025-03-15T10:30:00.000Z"} — UTC instant, ISO 8601
{"k":"vector","v":[1.5,2.5]}            — numeric embedding components
{"k":"bytea","v":"aGk="}                — bytes, base64
```

The original seven primitive kinds are immutable. The four type-mapping kinds
(`decimal`, `instant`, `vector`, `bytea`) are additive: older ext-json testees
never receive them; type-mapping testees must materialize them natively.

A testee implements exactly this codec for its language. Anything beyond
it — serialization, parsing, validation — is the implementation under
test and must come from the ported libraries, not be re-implemented in
the adapter.

## Crypto ops (additive — fabric-crypto surface)

Surface ops are plain-input (no tagged descriptors — key material is hex text):

- `{"id":"derive/gen-1","op":"derive","input":{"partA":"...","partB":"...","generation":1}}`
  → the testee derives the message key with the implementation under test and
  responds `{"k":"hex","v":"<64 lowercase hex chars>"}` on success.
- `{"id":"seal/simple-payload","op":"seal","input":{"key_hex":"...","iv_hex":"...","generation":1,"plaintext":"..."}}`
  → the testee encrypts the exact plaintext bytes with AES-256-GCM under the
  given key and fixed IV, appends the 16-byte tag, assembles the envelope
  `{enc,gen,iv,data}` and serializes it with the ext-json implementation
  under test. Success output is the wire text. This is the deterministic
  fixed-IV contraction: randomness is never involved; the primitive usage,
  tag ordering and envelope assembly ARE the implementation under test.
- `{"id":"neg/tampered-ciphertext","op":"open","input":{"wire":"...","keys":{"1":"<hex>"}}}`
  → the testee parses the envelope, resolves the key by generation from the
  `keys` map (absent generation means unknown — never a fallback), verifies
  and decrypts with the implementation under test, responds with the exact
  plaintext bytes on success or `ok:false` with the implementation's own
  error text on rejection. Round-trip coverage: the runner also drives `open`
  on every seal vector with that vector's own wire and key.

A crypto testee never judges: tampered inputs are ordinary opens to it.

## SQL generation ops (additive — sql-generation surface)

One request per golden case:

```json
{"id":"add/plain","op":"sql-generate","input":{"entity":"test_item","operation":"add","args":{"values":{"k":"object","v":{"name":{"k":"string","v":"fixture-item"},"note":{"k":"string","v":"a note"},"enabled":{"k":"bool","v":true}}},"actor":{"k":"string","v":"fixture-actor"}}}}
```

- `input.entity` is the wire entity name; `input.operation` is the repository
  method name (`add`, `update`, `delete`, `findByUUID`, `findAll`, `addMany`,
  `updateMany`, `deleteMany`); `input.args` carries the operation arguments
  beyond the entity, every leaf as a tagged descriptor. Per-operation keys:
  `add` → `values`+`actor`; `update` → `payload`+`actor` (identity, updates
  and version merged, exactly the repository signature); `delete` →
  `match`+`actor`; `findByUUID` → `uuid`; `findAll` → `filter`;
  `addMany`/`updateMany`/`deleteMany` → `rows`+`actor`.
- The testee materializes the descriptor args into native values, invokes
  the operation on the implementation under test against a **recording
  client**, and responds with the RAW transcript:

```json
{"id":"add/plain","ok":true,"output":{"k":"sql-transcript","v":[{"sql":"WITH ins AS (…","params":[{"k":"string","v":"fixture-item"}]}]}}
```

- `sql-transcript` is an ordered array of `{sql, params}` — one entry per
  client query the implementation emits, in execution order; `params` is the
  ordered array of tagged descriptors of the bound parameters. The SQL is
  reported raw: volatile temp-table suffixes are NOT masked by the testee.
  The mask rule lives runner-side — the testee never normalizes, never judges.

### The recording-client contract (what a port must implement)

The recording client is not a SQL executor. It records every `(text, params)`
pair in order and returns canned success-shaped results that keep the
implementation on its happy path:

1. A statement containing `public.pg_raise` WITHOUT a `RETURNING` clause is a
   guard probe: zero rows, `rowCount` 0.
2. A statement with a `RETURNING` clause, or starting with `SELECT` (and not
   a guard probe): exactly one entity-shaped row, `rowCount` 1. The row
   content never influences the generated SQL on the happy path — it only
   needs to be a complete row of the entity shape so hydration succeeds.
3. The bulk target write — `INSERT INTO`/`UPDATE` of the real table reading
   from a temp table: zero rows, `rowCount` = the number of input rows of the
   bulk operation.
4. Everything else (`BEGIN`, `COMMIT`, `SET LOCAL`, `CREATE TEMP TABLE`,
   temp-table inserts, …): zero rows, `rowCount` 0.
5. The client behaves as a pool-bound connection: `connect()` returns a
   client sharing the same transcript, `release()` is a no-op. This exercises
   the transaction-control path (`BEGIN`/`SET LOCAL`/`COMMIT`) exactly as in
   production.

If the implementation leaves the happy path mid-operation (throws), the
testee reports `ok:false` with the implementation's own error text — a
conformance signal, not something to hide.

## Meta ops (additive — entity-meta surface)

One request per golden snapshot entity:

```json
{"id":"meta/test_item","op":"meta-serve","input":{"entity":"test_item"}}
```

- The testee resolves the entity's production declaration through its own
  meta assembly chain and responds `{"k":"entity-meta","v":<the served object>}`
  — the exact object its `/meta` endpoint would serve, unaltered.
- Comparison is byte-level and lives runner-side alone: key order, derived
  action enablement, column defaults — everything is contractual. The testee
  never prunes, never sorts, never judges.

## HTTP ops (additive — http-crud surface)

One request per golden case; input is the case's `input` object verbatim:

```json
{"id":"create/success","op":"http-serve","input":{"method":"POST","path":"/api/v1/entities/test_item","user":"admin","body":{...},"store":"fixture-rows"}}
```

- `input.store` is the persistence scenario the testee MUST arrange before
  invoking: `fixture-rows` (the canonical fixture row exists) or `empty`
  (the store is empty). A recording-backed seam is the reference strategy —
  a port may equivalently use a real isolated store, but MUST NOT skip the
  arrangement.
- The testee executes the request through its real chain — fabricated
  transport is the reference strategy (no server socket needed) — and
  responds `{"k":"http-response","v":{"status":<number>,"body":<parsed body>}}`
  unaltered. DAL errors surfacing out of the chain MUST be mapped through
  the port's RFC 7807 boundary equivalent of `mapDalError`.
- `user` selects the gateway-headers identity fixture (`admin`/`user`/`none`)
  documented in spec/golden-format.md §6.6 — gateway-resolved auth is header
  deserialization; the fixture headers ARE the authenticated identity.
- Comparison is byte-level runner-side: status exact, body deep order-
  sensitive. The testee never normalizes, never judges.

## Migrations ops (additive — migration-outcomes surface)

Conformance for this surface requires a **live PG** by definition: the
surface is behavioral-on-real-DB — atomicity, advisory locks, registry
state and refusal behavior are DB-interaction semantics that no recording
seam can reproduce. The testee executes scenarios against the fixture
schema on a real PostgreSQL (the reference env pins PG 18.x error texts),
exactly like the reference extraction.

One request per golden case; input is `{"scenario": <the case scenario>}` —
complete and self-contained (golden-format §6.7):

```json
{"id":"apply/fresh-boot","op":"migrations-run","input":{"scenario":{"run":{"patches":[{"name":"001_create_alpha","content":"CREATE TABLE ..."}],"manifest":"valid","options":{"firstBoot":true}}}}}
```

Scenario contract for native ports:

1. **Reset** the fixture schema `fabric_spec_mig` (DROP CASCADE) — every case
   starts from byte-identical initial state.
2. If `seed_config_mode` is `"check"`, create the schema's `config_entries`
   table and seed `db_migration.mode = check` BEFORE anything else.
3. Materialize and execute each `arrange_runs` entry IN ORDER (outcomes
   discarded — they arrange state), then the measured `run`. Materialization
   per entry: write each patch file bytes verbatim (`content` is the full
   file), then — if `manifest` is `"valid"` — sign a manifest covering
   `signed_content ?? content` per patch with a throwaway ed25519 keypair
   (scaffolding, never part of outcomes); if `"absent"`, write no manifest.
4. Execute the measured run through the port's real migration engine with
   `options` verbatim. Capture the outcome in the contractual projection
   (§6.7): kind returned/thrown, result fields, registry rows ordered by
   patch_name — stamps excluded by contract definition.
5. Respond `{"k":"migration-outcome","v":<raw outcome>}` — NEVER mask the
   tmp path, never judge. The `<dbmeta-dir>` mask rule lives runner-side.
