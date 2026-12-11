# Golden Vector Format

Specification version: 0.1.0

Status: Frozen — this document freezes the physical and logical format of every
artifact under `golden/` as of milestone M1.5. Changes require a format version
bump and human-reviewed re-extraction.

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** in
this document are to be interpreted as described in RFC2119. These words are
normative only when they appear in uppercase.

## 1. Scope

This document defines the canonical format of the golden conformance artifacts:
the universal envelope, the case id namespace, the per-surface case schemas, the
determinism and volatility rules, the oracle property, and the manifest contract.
It exists so that a polyglot implementer — Python, C#, or any future language —
can consume the corpus without reading the TypeScript extraction tooling.

This document does not define the behavioral contract of any surface. Wire
codec semantics live in the surface specification chapters (for example
`spec/ext-json.md`); this document defines how those contracts are *carried*.

## 2. The Universal Envelope

Every file under `golden/` is a single JSON document.
Its top-level object MUST carry the fields `surface`, `version`, and `generated_by`:

- `surface` — string, the registered surface identifier (for example
  `ext-json`, `fabric-crypto`, `entity-meta`). It MUST match the surface name
  declared for the file in `spec/manifest.json`.
- `version` — integer, the golden format version of the file (see §3).
- `generated_by` — string, human-readable provenance naming the extractor and
  the reference implementation it ran.

Beyond the mandatory fields, a surface MAY carry informational fields that are
part of its captured contract (for example `algorithm` and `wire_format` on
`fabric-crypto`, or `invariants` on `entity-meta`). Such fields are registered
in the per-surface schema registry (§6).

The envelope MUST NOT contain timestamps, capture dates, random identifiers, or
any other volatile field: extraction output is a pure function of the reference
implementation (§8). In particular, no field named `generated_at` — nor any
field whose name ends in `_at` or denotes a timestamp — is permitted anywhere in
the envelope.

## 3. Golden Format Version vs Specification Version

Two distinct version concepts exist and MUST NOT be conflated:

1. **Golden format version** — the integer `version` field inside each golden
   file. It versions the *physical format* defined in this document. It is
   incremented only when the structure of the artifacts changes (envelope
   fields, case schemas, id rules).
2. **Specification version** (henceforth *spec version*) — the semver of a
   surface's prose contract, declared inside its specification chapter (for
   example `Specification version: 0.1.0` in `spec/ext-json.md`). It versions
   the *behavioral contract*. A surface may evolve its specification minor
   versions without any change to the golden format version.

`spec/manifest.json` records both, per surface, and the conformance specs
cross-validate them.

## 4. Surface Kinds

Two kinds of golden artifact exist:

- **vector-corpus** — the file carries arrays of independent cases, each with a
  unique `id`. Conformance is measured case by case. Examples: `ext-json`,
  `fabric-crypto`.
- **snapshot** — the file carries a single captured object rather than a case
  list. Conformance is measured by structural comparison of the object.
  Example: `entity-meta`, one file per captured entity.

The kind of every surface MUST be declared in the manifest.

## 5. Case Id Namespace

Within vector-corpus surfaces, every case carries an `id` matching
`category/case-name`:

- the id MUST match the regular expression `^[a-z0-9-]+/[a-z0-9-]+$` —
  lowercase ASCII letters, digits, and hyphens only;
- the category prefix groups cases by operation family (`ser`, `des`, `neg`,
  `derive`, `seal`, and future registered families);
- ids are centrally named, stable, and never reused for a different case:
  renaming an id is a breaking format change.

The `neg/` prefix marks negative cases — inputs that a conforming
implementation MUST reject. Rejection behavior is as contractual as acceptance.

## 6. Per-Surface Schema Registry

Each surface registers its case schemas here. Implementations MUST NOT infer
schemas from other surfaces.

### 6.1 `ext-json` (vector-corpus)

Sections: `ser`, `des`, `neg`.

- `ser` case: `{id, input, wire}` — `input` is a Tagged Descriptor of the value
  to serialize; `wire` is the exact expected output text. Example:
  `ser/bigint-huge`.
- `des` case: `{id, wire, expect}` — `wire` is the input text to parse;
  `expect` is the Tagged Descriptor of the resulting value. Example:
  `des/huge-int-exact`.
- `neg` case: `{id, wire, error_prefix}` — `wire` MUST be rejected.
  `error_prefix` is the captured start of the implementation's error text,
  truncated to the first 60 characters. Only the portion from the `ext-json:`
  marker onward is contractual; engine-specific prefixes (such as
  `SyntaxError:`) are not. Example: `neg/duplicate-key`.

### 6.2 `fabric-crypto` (vector-corpus)

Sections: `key_derivation`, `seal_fixed_iv`, `structural_random_iv`, `neg`,
plus the informational envelope fields `algorithm` and `wire_format`.

- `key_derivation` case: `{id, partA, partB, generation, key_hex, key_len}` —
  fully deterministic key-derivation capture. All key material is fixture-fake
  and labeled `FIXTURE-FAKE`. Example: `derive/gen-1`.
- `seal_fixed_iv` case: `{id, key_hex, iv_hex, generation, plaintext, wire}` —
  deterministic AES-256-GCM byte capture under a fixed fixture IV. `generation`
  is an explicit case input: the harness never derives it from the wire.
  Example: `seal/simple-payload`.
- `structural_random_iv` — a single object (not a case array) capturing shape
  facts of a real random-IV seal: sorted wire keys, `enc` value, IV base64url
  length. Randomness itself is never captured.
- `neg` case: `{id, wire, keys, error}` — replayable by construction: `wire`
  is the exact envelope text the open operation receives and `keys` maps
  generation strings to hex keys for the resolution step (empty when the case
  is an unknown-generation rejection). `error` is a stable machine-readable
  error code (for example `MESSAGE_INTEGRITY_VIOLATION`), not a prose message.
  The whole
  code is contractual.

### 6.3 `entity-meta` (snapshot)

One file per captured entity (`golden/meta/<entity>.json`). Sections: the
informational envelope fields `entity`, `service`, `invariants`, and the
captured object under `meta`. The snapshot is the contract; there are no case
ids.

### 6.4 `type-mapping` (vector-corpus)

Sections: `driver`, `hydrate`, `param`, `wire`, `neg`.

- `driver` case: `{id, pg_type, oid, wire, expect}` — PostgreSQL wire text is
  parsed by the captured driver parser into the tagged driver-side value.
  `oid` is the fixed PostgreSQL type oid, or `null` for extension types whose
  oid is database-assigned (for example pgvector). Environment-sensitive cases
  carry their explicit extraction input (for example `tz` on `timestamp`).
- `hydrate` case: `{id, pg_type, input, expect}` — a driver-side value is
  converted into the entity-side value for the declared storage type.
- `param` case: `{id, pg_type, input, expect}` — an entity-side value is
  converted into the PostgreSQL parameter representation.
- `wire` case: `{id, input, expect}` — an entity-side value is captured in its
  ext-json-safe wire shape.
- `neg` case: `{id, input, error_prefix}` — invalid conversion input MUST be
  rejected. `error_prefix` follows the same first-60-characters rule as §6.1.

### 6.5 `sql-generation` (vector-corpus)

Sections: `cases`, plus the informational envelope fields `entity_shape` and
`normalization`.

- `cases` item: `{id, op, entity, input, transcript}` — one invocation of a
  repository operation on the captured entity shape. `op` is the repository
  method name; `entity` is the wire entity name.
- `input` item: object keyed by operation argument name (`values`/`payload`/
  `match`/`uuid`/`filter`/`rows`/`actor` — see `harness/testee-protocol.md`
  sql-generation ops), every leaf a Tagged Descriptor. It is the COMPLETE
  invocation input beyond the entity: a conformance testee can be driven from
  the golden alone, never by reading extractor source.
- `transcript` item: `{sql, params}` — one client query exactly as emitted by
  the reference implementation, in execution order. `params` is the ordered
  array of Tagged Descriptors for the bound parameters of that statement.
- Transaction-control statements (`BEGIN`, `COMMIT`, `SET LOCAL
  statement_timeout`) are part of the transcript when the operation emits them:
  transactional shape is implementer-visible behavior, not transport noise.
- Bulk temporary-table names contain a random hexadecimal suffix in the
  reference implementation. The extractor MUST mask that suffix as
  `XXXXXXXXXXXXXXXX` while preserving the truthful table-kind and entity parts
  (for example `tmp_update_test_items_XXXXXXXXXXXXXXXX`). This is a volatility
  mask, never a byte-mute: the remainder of the statement stays byte-exact.

### 6.6 `http-crud` (vector-corpus)

Sections: `cases`, plus the informational envelope fields `entity`, `service`
and `invariants`.

- `cases` item: `{id, input, response}` — one HTTP invocation of the canonical
  entity CRUD surface (`/api/v1/entities/test_item/...`) and the exact wire
  response the reference implementation produces for it.
- `input` item: `{method, path, user, body?}` — the complete replayable
  request. `path` carries the query string when the contract requires one
  (e.g. `?version=1` on DELETE). `user` is the caller profile
  (`admin`/`user`/`none`): RBAC outcomes are part of the wire contract, and
  the profile encodes exactly which authenticated identity class the gateway
  would forward as `x-user-*` headers. `body` is the JSON request payload for
  write verbs.
- `response` item: `{status, body}` — the status code and the parsed response
  body exactly as serialized on the wire (ext-json). Error bodies are the
  RFC 7807 problem-details shape (`type`/`title`/`status`/`detail`/
  `instance`/`internal_code`), including the DAL error taxonomy produced by
  the shared `mapDalError` server boundary (`urn:primebrick:errNN` types).
- Extraction is server-less but chain-faithful: transport is fabricated,
  persistence is recording-backed at the pg driver seam, and every layer
  between — auth header deserialization, RBAC enforcement, envelope
  validation, the production DomainService, the RFC 7807 mapping — is the
  reference implementation executing. The internal-provenance transport edge
  (signature verification) is out of scope for this surface by construction:
  the golden captures the chain downstream of the edge, exactly what the
  gateway-forwarded identity produces.
- Responses materialize fixture rows only; there is no wall-clock or random
  input anywhere, so no normalization mask exists for this surface.

### 6.7 `migration-outcomes` (vector-corpus)

Sections: `cases`, plus the informational envelope `invariants`.

- `cases` item: `{id, input, outcome}` — one `runMigrations` invocation of
  the reference migration engine against the dev-machine live PG, and the
  exact outcome the engine produces.
- `input` item: `{setup, patches, options}` — the replayable scenario:
  schema state preparation, fixture patch set, engine options (`firstBoot`,
  `approvedReviews`). Fixture patch content is deterministic, authored
  programmatically by the extractor.
- `outcome` item: `{kind, result?, error?, registry?}` — `kind` is
  `returned` (the engine produced a `MigrationRunResult`) or `thrown` (the
  engine refused/failed closed). `result` is the projected run result —
  mode/degraded/applied/failed/pendingReview/skipped/securityEvents —
  never the volatile stamps. `error` is the exact thrown message.
  `registry` is the post-run projection of
  `<schema>.primebrick_database_patches`: patch_name/status/attempts/
  atomic/error — NEVER duration_ms/applied_at/updated_at/signed_key_id,
  which are engine stamps, not contract.
- This surface is behavioral-on-real-DB BY DEFINITION: atomicity, advisory
  locks and registry state are DB-interaction semantics. Extraction runs
  against the documented dev-machine PG (the same DATABASE_URL as the dal
  suite), with the fixture schema dropped+recreated per case group, so the
  oracle property holds by construction. PG-generated error texts are
  pinned to the env major version (PG 18.x at capture time) — an env major
  upgrade is a governed re-extraction event with a human-reviewed diff.
- Normalization registry: the extractor's temporary db-meta directory
  carries a random suffix; engine messages embedding that path are masked
  to the stable placeholder `<dbmeta-dir>`. Volatility mask, never
  byte-mute — same class as the sql-generation temp-table mask.
- Thrown outcomes never carry `securityEvents` — the engine's result
  object does not escape a throw (evidence: engine.ts securityEvents.push
  precedes throw, internally). The refusal taxonomy lives in the exact
  error message.

## 7. Tagged Descriptors

Golden corpora cannot carry language-native bigint values inside JSON. They use
the Tagged Descriptor codec defined in `harness/testee-protocol.md` and
normatively described in `spec/ext-json.md` §8. The immutable primitive kinds
are `bigint`, `number`, `string`, `bool`, `null`, `array`, `object`, plus the
harness meta-descriptor `wire`; the type-mapping surface additively uses
`decimal`, `instant`, `vector`, and `bytea`. Object key order inside
descriptors is significant and represents wire order.

## 8. Determinism — Extraction Is a Pure Function

Re-running an extractor against the same reference implementation MUST produce
byte-identical output. Consequently:

1. Golden files MUST NOT contain timestamps or any volatile capture metadata.
   Provenance of *when* content changed lives in version control history, which
   is strictly more accurate.
2. Where behavior is inherently non-deterministic (for example random IVs in
   sealing), the extractor MUST capture only deterministic structure or use
   fixed fixture inputs, never the random bytes.
3. Escape-bearing strings in cases MUST be constructed programmatically in the
   extractor, never hand-written as nested escapes.

## 9. The Oracle Property

Golden files are extraction output and MUST NOT be hand-edited, ever. Contract
evolution follows exactly one path: the reference implementation changes → the
extractor re-runs → the resulting diff is human-reviewed → the change is
committed. A hand-edited golden is indistinguishable from a fabricated claim of
conformance and invalidates the corpus it touches.

The conformance suite verifies the oracle property mechanically: it re-runs the
extractors and requires byte-identical regeneration of the committed files,
with no masking or normalization of any field.

## 10. Comparison Registry

Comparison semantics are registered per surface in its specification chapter,
never inside this format document. For `ext-json` they are defined in
`spec/ext-json.md` §9: serialization compares byte-exactly, deserialization
compares Tagged Descriptors structurally with object key order significant,
negative cases compare the contractual error body from the `ext-json:` marker
onward. Judgment belongs to the conformance runner alone; a testee executes and
reports, never decides what is expected.

## 11. The Manifest

`spec/manifest.json` is the machine-readable entry point to the corpus. It MUST
declare `manifest_version` (integer) and a `surfaces` array in which every
entry carries:

- `surface` — the surface identifier, matching the golden envelope;
- `kind` — `vector-corpus` or `snapshot`;
- `spec_chapter` — path to the surface specification chapter, or `null` while
  the chapter is pending its milestone;
- `spec_version` — the semver declared in that chapter, or `null` while the
  chapter is pending;
- `golden` — path to the golden artifact;
- `golden_format_version` — integer, matching the envelope `version` field;
- `counts` — for vector-corpus surfaces, an object mapping each case-array
  section name to its exact case count. Counts are truthful, never
  aspirational: the conformance suite compares them against the real arrays.

Surfaces with no prose chapter yet (chapter milestones are sequenced after the
extraction milestones) declare `spec_chapter` and `spec_version` as `null`.
A `null` chapter is an honest statement about sequencing, not a missing
contract: the behavioral truth of such a surface currently lives in its golden
capture alone.

## 12. Non-Goals

- This document does not version or constrain the harness transport protocol;
  that contract lives in `harness/testee-protocol.md`.
- Per-case files (one file per case id) were considered and rejected: a single
  artifact per surface is the atomic unit of the format version, and case ids
  already provide central naming within it.
- Content hashing of golden files is not part of the format at this version.
  Integrity of the corpus is guaranteed by version control and the oracle
  property; a consumer-side hash may be added additively if a conformance
  consumer requires it.
- The format does not prescribe how future surfaces structure their sections:
  new surfaces register their schemas here when their extraction milestone
  lands.
