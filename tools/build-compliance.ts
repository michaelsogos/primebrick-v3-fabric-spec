/**
 * build-compliance — machine generator of the compliance matrix (M3.2).
 * DR-6 doctrine in the ratified local form (M1.8): the matrix is produced
 * ONLY by this tool from real harness executions, never hand-edited;
 * blank means honestly unknown, never forgotten.
 *
 * Two phases:
 *  - default (or --run): execute the six harness runs against the TS
 *    reference testees into harness/out/compliance/ (same environmental
 *    constraint as extraction — migration-outcomes needs the dev-machine
 *    live PG), then emit. This is `bun run compliance:update`.
 *  - --emit-only: skip execution, read the existing reports, compute the
 *    emission bytes and compare them against the committed matrix — a
 *    READ-ONLY oracle since 2026-12-30 (ratified user option A after the
 *    measured corrosion incident: in partial lanes the local reports are
 *    absent or stale and rewriting in place fabricated red cells wholesale,
 *    804 cases cs/rs true→false in one suite run). Drift is a nonzero-exit
 *    verdict, never a silent rewrite. This phase is deterministic given the
 *    same reports — the oracle property the spec enforces byte-for-byte.
 *
 * Matrix semantics (OTel format): rows = surfaces, columns = languages
 * (ts/py/cs/rs). "+" = conforming by harness execution, "-" = measured
 * and failing, blank = unknown/unmeasured.
 * op: its ts cell is honestly blank — extraction fidelity is not
 * conformance, and the matrix never lies about what was measured.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const HARNESS_SURFACES: { surface: string; golden: string; testee: string }[] = [
  { surface: "ext-json", golden: "golden/ext-json/vectors.json", testee: "harness/testees/ts/ext-json-testee.ts" },
  { surface: "fabric-crypto", golden: "golden/crypto/vectors.json", testee: "harness/testees/ts/crypto-testee.ts" },
  { surface: "signature-ed25519", golden: "golden/signature-ed25519/vectors.json", testee: "harness/testees/ts/signature-ed25519-testee.ts" },
  { surface: "canonical-json", golden: "golden/canonical-json/vectors.json", testee: "harness/testees/ts/canonical-json-testee.ts" },
  { surface: "brick-certification", golden: "golden/brick-certification/vectors.json", testee: "harness/testees/ts/brick-certification-testee.ts" },
  { surface: "sql-generation", golden: "golden/sql/vectors.json", testee: "harness/testees/ts/sql-testee.ts" },
  { surface: "entity-meta", golden: "golden/meta/test_item.json", testee: "harness/testees/ts/meta-testee.ts" },
  { surface: "entity-meta-derivation", golden: "golden/entity-meta-derivation/vectors.json", testee: "harness/testees/ts/entity-meta-derivation-testee.ts" },
  { surface: "schema-ddl-generation", golden: "golden/schema-ddl-generation/vectors.json", testee: "harness/testees/ts/schema-ddl-generation-testee.ts" },
  { surface: "schema-diff-evolution", golden: "golden/schema-diff-evolution/vectors.json", testee: "harness/testees/ts/schema-diff-evolution-testee.ts" },
  { surface: "type-mapping", golden: "golden/type-mapping/vectors.json", testee: "harness/testees/ts/type-mapping-testee.ts" },
  { surface: "http-crud", golden: "golden/http/vectors.json", testee: "harness/testees/ts/http-testee.ts" },
  { surface: "migration-outcomes", golden: "golden/migrations/vectors.json", testee: "harness/testees/ts/migrations-testee.ts" },
  { surface: "write-path", golden: "golden/write-path/vectors.json", testee: "harness/testees/ts/write-testee.ts" },
  { surface: "write-modes-runtime", golden: "golden/write-modes-runtime/vectors.json", testee: "harness/testees/ts/write-modes-testee.ts" },
  { surface: "ref-display-joins", golden: "golden/ref-display-joins/vectors.json", testee: "harness/testees/ts/ref-display-testee.ts" },
  { surface: "iana-pair-validation", golden: "golden/iana-pair-validation/vectors.json", testee: "harness/testees/ts/iana-pair-testee.ts" },
  { surface: "field-value-validation", golden: "golden/field-value-validation/vectors.json", testee: "harness/testees/ts/field-value-validation-testee.ts" },
  { surface: "sequence-runtime", golden: "golden/sequence-runtime/vectors.json", testee: "harness/testees/ts/sequence-testee.ts" },
  { surface: "cache-runtime", golden: "golden/cache-runtime/vectors.json", testee: "harness/testees/ts/cache-testee.ts" },
  { surface: "entity-authoring-parity", golden: "golden/entity-authoring-parity/vectors.json", testee: "harness/testees/ts/authoring-parity-testee.ts" },
  { surface: "read-path", golden: "golden/read-path/vectors.json", testee: "harness/testees/ts/read-testee.ts" },
  { surface: "events", golden: "golden/events/vectors.json", testee: "harness/testees/ts/events-testee.ts" },
  { surface: "schema-domain", golden: "golden/schema-domain/vectors.json", testee: "harness/testees/ts/schema-domain-testee.ts" },
  { surface: "service-lifecycle", golden: "golden/service-lifecycle/vectors.json", testee: "harness/testees/ts/service-lifecycle-testee.ts" },
  { surface: "config-resolution", golden: "golden/config-resolution/vectors.json", testee: "harness/testees/ts/config-resolution-testee.ts" },
  { surface: "auth-gateway-identity", golden: "golden/auth-gateway-identity/vectors.json", testee: "harness/testees/ts/auth-gateway-identity-testee.ts" },
  { surface: "http-provenance", golden: "golden/http-provenance/vectors.json", testee: "harness/testees/ts/http-provenance-testee.ts" },
  { surface: "http-server-boot", golden: "golden/http-server-boot/vectors.json", testee: "harness/testees/ts/http-server-boot-testee.ts" },
  { surface: "rpc-route-dispatch", golden: "golden/rpc-route-dispatch/vectors.json", testee: "harness/testees/ts/rpc-route-dispatch-testee.ts" },
  { surface: "route-auth-rbac", golden: "golden/route-auth-rbac/vectors.json", testee: "harness/testees/ts/route-auth-rbac-testee.ts" },
  { surface: "route-apikey-auth", golden: "golden/route-apikey-auth/vectors.json", testee: "harness/testees/ts/route-apikey-auth-testee.ts" },
  { surface: "route-mfa-stepup", golden: "golden/route-mfa-stepup/vectors.json", testee: "harness/testees/ts/route-mfa-stepup-testee.ts" },
  { surface: "route-sse-stream", golden: "golden/route-sse-stream/vectors.json", testee: "harness/testees/ts/route-sse-stream-testee.ts" },
  { surface: "route-traffic-enforcement", golden: "golden/route-traffic-enforcement/vectors.json", testee: "harness/testees/ts/route-traffic-enforcement-testee.ts" },
  { surface: "entity-crud-core", golden: "golden/entity-crud-core/vectors.json", testee: "harness/testees/ts/entity-crud-core-testee.ts" },
  { surface: "entity-list-composition", golden: "golden/entity-list-composition/vectors.json", testee: "harness/testees/ts/entity-list-composition-testee.ts" },
  { surface: "entity-meta-merge", golden: "golden/entity-meta-merge/vectors.json", testee: "harness/testees/ts/entity-meta-merge-testee.ts" },
  { surface: "nav-derivation", golden: "golden/nav-derivation/vectors.json", testee: "harness/testees/ts/nav-derivation-testee.ts" },
  { surface: "entity-extended-ops", golden: "golden/entity-extended-ops/vectors.json", testee: "harness/testees/ts/entity-extended-ops-testee.ts" },
  { surface: "entity-export-engine", golden: "golden/entity-export-engine/vectors.json", testee: "harness/testees/ts/entity-export-engine-testee.ts" },
  { surface: "service-routes-composition", golden: "golden/service-routes-composition/vectors.json", testee: "harness/testees/ts/service-routes-composition-testee.ts" },
  { surface: "microservice-boot-env", golden: "golden/microservice-boot-env/vectors.json", testee: "harness/testees/ts/microservice-boot-env-testee.ts" },
  { surface: "message-key-provider", golden: "golden/message-key-provider/vectors.json", testee: "harness/testees/ts/message-key-provider-testee.ts" },
  { surface: "secret-vault-reader", golden: "golden/secret-vault-reader/vectors.json", testee: "harness/testees/ts/secret-vault-reader-testee.ts" },
  { surface: "boot-orchestration", golden: "golden/boot-orchestration/vectors.json", testee: "harness/testees/ts/boot-orchestration-testee.ts" },
  { surface: "logger-format", golden: "golden/logger-format/vectors.json", testee: "harness/testees/ts/logger-format-testee.ts" },
  { surface: "dal-error-mapping", golden: "golden/dal-error-mapping/vectors.json", testee: "harness/testees/ts/dal-error-mapping-testee.ts" },
  // W-FLE.5 — RAM query index for hot FLE-secured columns + list planner extraction
  { surface: "fle-query-plane", golden: "golden/fle-query-plane/vectors.json", testee: "harness/testees/ts/fle-query-plane-testee.ts" },
  // W-FLE.6 — the erasure circle: crypto-shredding primitive + post-oblio read/write semantics
  { surface: "fle-erasure", golden: "golden/fle-erasure/vectors.json", testee: "harness/testees/ts/fle-erasure-testee.ts" },
];
// Native-language testees measured in addition to the TS reference (WP1.a+).
// Additive: a surface appears here only when a real native implementation
// exists. The py/cs/rs cells fill ONLY from these executions — never from
// assumption. If a language runtime is unavailable on the machine the
// report simply never exists and the cells stay honestly blank.
// CS-W01: the cs column fills only where a composite-testee adapter exists
// AND a real containerized execution has already passed — registration after
// the fact, never before (plan §7.2). The execution runs in the pinned dev
// container (SAC doctrine); absent docker the report never exists and the
// cells stay honestly blank, exactly like a missing python runtime.
const CS_TESTEES: Record<string, string> = {
  "ext-json": "harness/testees/cs/ext-json.cs",
  // CS-W02 MG1 — registered after the fact: 16/16 real containerized
  // execution already green before this line existed (plan §7.2 doctrine).
  "fabric-crypto": "harness/testees/cs/fabric-crypto.cs",
  // CS-W02 MG1 — shell-native surface (user-ratified 2026-12-18): 37/37 real
  // containerized execution already green before this line existed.
  "type-mapping": "harness/testees/cs/type-mapping.cs",
  // CS-W02 MG1 — converted surface (class-A pipeline, coverage 0 unresolved):
  // 13/13 real containerized execution already green before this line existed.
  "schema-domain": "harness/testees/cs/schema-domain.cs",
  // CS-W03 batch-12 — the entity-declaration surface: 66/66 real containerized
  // execution already green before this line existed (the attribute path is
  // proven end-to-end — native C# attributes derive byte-conformant metadata).
  "entity-meta-derivation": "harness/testees/cs/entity-meta-derivation.cs",
};
// RS-W02 — registered after the fact, same doctrine as cs: the 45/45 real
// containerized execution was already green before this table existed
// (registration after measurement, never before — plan §7.2).
const RS_TESTEES: Record<string, string> = {
  "ext-json": "harness/testees/rs/ext-json.rs",
  // RS-W03 — registered after the fact: the 16/16 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "fabric-crypto": "harness/testees/rs/fabric-crypto.rs",
  // RS-W76a — registered after the fact: the 38/38 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "canonical-json": "harness/testees/rs/canonical-json.rs",
  // RS-W76b — registered after the fact: the 24/24 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "signature-ed25519": "harness/testees/rs/signature-ed25519.rs",
  // RS-W76c — registered after the fact: the 18/18 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "brick-certification": "harness/testees/rs/brick-certification.rs",
  // RS-W04 — registered after the fact: the 37/37 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "type-mapping": "harness/testees/rs/type-mapping.rs",
  // RS-W05 — registered after the fact: the 3/3 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "entity-authoring-parity": "harness/testees/rs/entity-authoring-parity.rs",
  // RS-W06 — registered after the fact: the 8/8 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "sql-generation": "harness/testees/rs/sql.rs",
  // RS-W07 — registered after the fact: the 11/11 harness measurement on
  // live PG exists before this line does, never the reverse.
  "migration-outcomes": "harness/testees/rs/migrations.rs",
  // RS-W08 — registered after the fact: the 10/10 harness measurement on
  // live PG exists before this line does, never the reverse.
  "write-path": "harness/testees/rs/write-path.rs",
  // RS-W09 — registered after the fact: the 17/17 harness measurement on
  // live PG exists before this line does, never the reverse.
  "read-path": "harness/testees/rs/read-path.rs",
  // RS-W10 — registered after the fact: the 6/6 harness measurement on
  // live PG+NATS exists before this line does, never the reverse.
  "events": "harness/testees/rs/events.rs",
  // RS-W11 — registered after the fact: the 13/13 harness measurement on
  // live PG exists before this line does, never the reverse.
  "schema-domain": "harness/testees/rs/schema-domain.rs",
  // RS-W12 — registered after the fact: the 8/8 harness measurement on
  // the live fixture broker :4229 exists before this line does, never the reverse.
  "service-lifecycle": "harness/testees/rs/service-lifecycle.rs",
  // RS-W13 — registered after the fact: the 1/1 byte-exact order-sensitive
  // measurement exists before this line does, never the reverse.
  "entity-meta": "harness/testees/rs/entity-meta.rs",
  // RS-W14 — registered after the fact: the 9/9 harness measurement on
  // the live fixture broker :4229 exists before this line does, never the reverse.
  "config-resolution": "harness/testees/rs/config-resolution.rs",
  // RS-W15 — registered after the fact: the 9/9 harness measurement
  // exists before this line does, never the reverse.
  "auth-gateway-identity": "harness/testees/rs/auth-gateway-identity.rs",
  // RS-W16 — registered after the fact: the 11/11 harness measurement on
  // the real axum wire exists before this line does, never the reverse.
  "http-server-boot": "harness/testees/rs/http-server-boot.rs",
  // RS-W17 — registered after the fact: the 18/18 harness measurement on
  // the real wire (router mounted on the W16 server) exists before this
  // line does, never the reverse.
  "rpc-route-dispatch": "harness/testees/rs/rpc-route-dispatch.rs",
  // RS-W18 — registered after the fact: the 9/9 harness measurement on
  // the real wire (user chain + rbac enforced) exists before this line
  // does, never the reverse.
  "route-auth-rbac": "harness/testees/rs/route-auth-rbac.rs",
  // RS-W19 — registered after the fact: the 10/10 harness measurement on
  // the real wire (sha256 key lookup + ordered taxonomy) exists before
  // this line does, never the reverse.
  "route-apikey-auth": "harness/testees/rs/route-apikey-auth.rs",
  // RS-W20 — registered after the fact: the 8/8 harness measurement on
  // the real wire (mfa consume chain, chain-order proofs) exists before
  // this line does, never the reverse.
  "route-mfa-stepup": "harness/testees/rs/route-mfa-stepup.rs",
  // RS-W21 — registered after the fact: the 7/7 harness measurement on
  // the real wire (lazy writer, exact SSE framing over real HTTP) exists
  // before this line does, never the reverse.
  "route-sse-stream": "harness/testees/rs/route-sse-stream.rs",
  // RS-W22 — registered after the fact: the 17/17 harness measurement on
  // the real wire (traffic chain before auth, ip-key derivation, fail-open,
  // success reward) exists before this line does, never the reverse.
  "route-traffic-enforcement": "harness/testees/rs/route-traffic-enforcement.rs",
  // RS-W23 — registered after the fact: the 14/14 harness measurement over
  // the real entity CRUD factory (bracket-query parser, envelope/version/
  // reasons guards, permission-derived registration) exists before this
  // line does, never the reverse.
  "entity-crud-core": "harness/testees/rs/entity-crud-core.rs",
  // RS-W24 — registered after the fact: the 21/21 harness measurement over
  // the real extended operations (normalizing validators, check-exists
  // unique-probe derivation, audit-actors capability route) exists before
  // this line does, never the reverse.
  "entity-extended-ops": "harness/testees/rs/entity-extended-ops.rs",
  // RS-W25 — registered after the fact: the 42/42 harness measurement on
  // live PG exists before this line does, never the reverse.
  "entity-list-composition": "harness/testees/rs/entity-list-composition.rs",
  "entity-meta-merge": "harness/testees/rs/entity-meta-merge.rs",
  // RS-W27 — registered after the fact: the 19/19 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "nav-derivation": "harness/testees/rs/nav-derivation.rs",
  // RS-W28 — registered after the fact: the 35/35 harness measurement on
  // the real export surface (csv/html/xlsx dialects, template recreation,
  // appendix masking, denial taxonomy) exists before this line does,
  // never the reverse — measured inside the lane conformance-box,
  // never on the host (2026-12-24 docker-dev doctrine).
  "entity-export-engine": "harness/testees/rs/entity-export-engine.rs",
  "service-routes-composition": "harness/testees/rs/service-routes-composition.rs",
  "microservice-boot-env": "harness/testees/rs/microservice-boot-env.rs",
  "message-key-provider": "harness/testees/rs/message-key-provider.rs",
  "secret-vault-reader": "harness/testees/rs/secret-vault-reader.rs",
  // RS-W33 — registered after the fact: the 9/9 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "boot-orchestration": "harness/testees/rs/boot-orchestration.rs",
  // RS-W34 — registered after the fact: the 15/15 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "logger-format": "harness/testees/rs/logger-format.rs",
  // RS-W35 — registered after the fact: the 25/25 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "http-provenance": "harness/testees/rs/http-provenance.rs",
  // RS-W-ERR.1 — registered after the fact: the 26/26 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "dal-error-mapping": "harness/testees/rs/dal-error-mapping.rs",
  // RS-W36 — registered after the fact: the 66/66 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "entity-meta-derivation": "harness/testees/rs/entity-meta-derivation.rs",
  // RS-W52 — registered after the fact: the 119/119 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "field-value-validation": "harness/testees/rs/field-value-validation.rs",
  // RS-W53 — registered after the fact: the 9/9 harness measurement on
  // live PG exists before this line does, never the reverse.
  "fle-erasure": "harness/testees/rs/fle-erasure.rs",
  // RS-W54 — same doctrine: the 24/24 harness measurement on live PG
  // exists before this line does, never the reverse.
  "fle-query-plane": "harness/testees/rs/fle-query-plane.rs",
  // RS-W55 — same doctrine: the 11/11 harness measurement exists before
  // this line does, never the reverse.
  "http-crud": "harness/testees/rs/http-crud.rs",
  "schema-ddl-generation": "harness/testees/rs/schema-ddl-generation.rs",
  "schema-diff-evolution": "harness/testees/rs/schema-diff-evolution.rs",
  // RS-W38 — registered after the fact: the 13/13 harness measurement
  // exists before this line does, never the reverse (registration doctrine).
  "write-modes-runtime": "harness/testees/rs/write-modes.rs",
  // RS-W39 — same doctrine: the 7/7 measurement exists before this line.
  "ref-display-joins": "harness/testees/rs/ref-display.rs",
  // RS-W40 — same doctrine: the 8/8 measurement exists before this line.
  "iana-pair-validation": "harness/testees/rs/iana-pair.rs",
  // RS-W41 — same doctrine: the 9/9 measurement exists before this line.
  "sequence-runtime": "harness/testees/rs/sequence.rs",
  "cache-runtime": "harness/testees/rs/cache.rs",
};

// GO-W02 — registered after the fact, same doctrine as cs/rs: the 45/45
// real containerized execution was already green before this table existed
// (registration after measurement, never before — plan §7.2).
const GO_TESTEES: Record<string, string> = {
  "ext-json": "harness/testees/go/ext-json.go",
  // GO-W04 — registered after the fact, same doctrine: the 16/16 real
  // containerized execution was already green before this line existed
  // (registration after measurement, never before).
  "fabric-crypto": "harness/testees/go/fabric-crypto.go",
  // GO-W05 — 66/66 + 3/3 measured green before registration, same doctrine.
  "entity-meta-derivation": "harness/testees/go/entity-meta-derivation.go",
  "entity-authoring-parity": "harness/testees/go/entity-authoring-parity.go",
};

const PY_TESTEES: Record<string, string> = {
  "ext-json": "harness/testees/py/ext-json-testee.py",
  "fabric-crypto": "harness/testees/py/crypto-testee.py",
  // W-SIG.1 — registered after the fact: the 24/24 real containerized
  // execution was already green before this line existed (registration doctrine).
  "signature-ed25519": "harness/testees/py/signature-ed25519-testee.py",
  "sql-generation": "harness/testees/py/sql-testee.py",
  "http-crud": "harness/testees/py/http-testee.py",
  "entity-meta": "harness/testees/py/meta-testee.py",
  "entity-meta-derivation": "harness/testees/py/entity-meta-derivation-testee.py",
  "schema-ddl-generation": "harness/testees/py/schema-ddl-generation-testee.py",
  "schema-diff-evolution": "harness/testees/py/schema-diff-evolution-testee.py",
  "type-mapping": "harness/testees/py/type-mapping-testee.py",
  "migration-outcomes": "harness/testees/py/migrations-testee.py",
  "write-path": "harness/testees/py/write-testee.py",
  "write-modes-runtime": "harness/testees/py/write-modes-testee.py",
  "ref-display-joins": "harness/testees/py/ref-display-testee.py",
  "iana-pair-validation": "harness/testees/py/iana-pair-testee.py",
  "field-value-validation": "harness/testees/py/field-value-validation-testee.py",
  "sequence-runtime": "harness/testees/py/sequence-testee.py",
  "cache-runtime": "harness/testees/py/cache-testee.py",
  "entity-authoring-parity": "harness/testees/py/authoring-parity-testee.py",
  "read-path": "harness/testees/py/read-testee.py",
  "entity-list-composition": "harness/testees/py/entity-list-composition-testee.py",
  "entity-meta-merge": "harness/testees/py/entity-meta-merge-testee.py",
  "nav-derivation": "harness/testees/py/nav-derivation-testee.py",
  "events": "harness/testees/py/events-testee.py",
  "schema-domain": "harness/testees/py/schema-domain-testee.py",
  "service-lifecycle": "harness/testees/py/service-lifecycle-testee.py",
  "config-resolution": "harness/testees/py/config-resolution-testee.py",
  "auth-gateway-identity": "harness/testees/py/auth-gateway-identity-testee.py",
  "http-provenance": "harness/testees/py/http-provenance-testee.py",
  "http-server-boot": "harness/testees/py/http-server-boot-testee.py",
  "rpc-route-dispatch": "harness/testees/py/rpc-route-dispatch-testee.py",
  "route-auth-rbac": "harness/testees/py/route-auth-rbac-testee.py",
  "route-apikey-auth": "harness/testees/py/route-apikey-auth-testee.py",
  "route-mfa-stepup": "harness/testees/py/route-mfa-stepup-testee.py",
  "route-sse-stream": "harness/testees/py/route-sse-stream-testee.py",
  "route-traffic-enforcement": "harness/testees/py/route-traffic-enforcement-testee.py",
  "entity-crud-core": "harness/testees/py/entity-crud-core-testee.py",
  "entity-extended-ops": "harness/testees/py/entity-extended-ops-testee.py",
  "entity-export-engine": "harness/testees/py/entity-export-engine-testee.py",
  "service-routes-composition": "harness/testees/py/service-routes-composition-testee.py",
  "microservice-boot-env": "harness/testees/py/microservice-boot-env-testee.py",
  "message-key-provider": "harness/testees/py/message-key-provider-testee.py",
  "secret-vault-reader": "harness/testees/py/secret-vault-reader-testee.py",
  "boot-orchestration": "harness/testees/py/boot-orchestration-testee.py",
  "logger-format": "harness/testees/py/logger-format-testee.py",
  // W-ERR.1 — registered after the fact, same doctrine as cs/rs: the 26/26
  // real containerized execution was already green before this line existed.
  "dal-error-mapping": "harness/testees/py/dal-error-mapping-testee.py",
  // W-FLE.5 — registered after the fact: the 24/24 byte-exact measurement
  // exists before this line does, never the reverse (registration doctrine).
  "fle-query-plane": "harness/testees/py/fle-query-plane-testee.py",
  // W-FLE.6 — same doctrine: the 9/9 byte-exact measurement precedes registration.
  "fle-erasure": "harness/testees/py/fle-erasure-testee.py",
};

const OUT_DIR = "harness/out/compliance";
const emitOnly = process.argv.includes("--emit-only");

// ── phase 1: fresh harness evidence ─────────────────────────────────────────
if (!emitOnly) {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const h of HARNESS_SURFACES) {
    const out = `${OUT_DIR}/${h.surface}.json`;
    const r = spawnSync("bun", ["harness/run.ts", h.golden, h.testee, out], { encoding: "utf8", timeout: 300_000 });
    if (!existsSync(out)) {
      console.error(`harness run produced no report for ${h.surface}: ${(r.stderr ?? "").slice(0, 300)}`);
      process.exit(1);
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    console.log(`  ${h.surface}: PASS ${report.totals.pass} FAIL ${report.totals.fail}`);
  }
  for (const [surface, testee] of Object.entries(PY_TESTEES)) {
    const golden = HARNESS_SURFACES.find((h) => h.surface === surface)?.golden;
    if (!golden) continue;
    const out = `${OUT_DIR}/${surface}.py.json`;
    spawnSync("bun", ["harness/run.ts", golden, testee, out], { encoding: "utf8", timeout: 300_000 });
    if (!existsSync(out)) {
      // python conformance runs inside the dev container BY DOCTRINE — the
      // measurement is always available on a correctly provisioned machine.
      // A missing report is therefore never a blank cell: it is a broken
      // environment or a crashing testee, and the matrix must not regenerate
      // over it (docs/ai/conformance-environment.md).
      console.error(`  ${surface} [py]: no report — python conformance is docker-executed by doctrine; a missing report means a broken environment or a crashing testee. Refusing to emit a matrix over absent evidence.`);
      process.exit(1);
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    console.log(`  ${surface} [py]: PASS ${report.totals.pass} FAIL ${report.totals.fail}`);
  }
  for (const [surface, testee] of Object.entries(CS_TESTEES)) {
    const golden = HARNESS_SURFACES.find((h) => h.surface === surface)?.golden;
    if (!golden) continue;
    const out = `${OUT_DIR}/${surface}.cs.json`;
    spawnSync("bun", ["harness/run.ts", golden, testee, out], { encoding: "utf8", timeout: 600_000 });
    if (!existsSync(out)) {
      console.warn(`  ${surface} [cs]: no report — dockerized cs measurement unavailable on this machine`);
      continue;
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    console.log(`  ${surface} [cs]: PASS ${report.totals.pass} FAIL ${report.totals.fail}`);
  }
  for (const [surface, testee] of Object.entries(RS_TESTEES)) {
    const golden = HARNESS_SURFACES.find((h) => h.surface === surface)?.golden;
    if (!golden) continue;
    const out = `${OUT_DIR}/${surface}.rs.json`;
    spawnSync("bun", ["harness/run.ts", golden, testee, out], { encoding: "utf8", timeout: 600_000 });
    if (!existsSync(out)) {
      console.warn(`  ${surface} [rs]: no report — dockerized rs measurement unavailable on this machine`);
      continue;
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    console.log(`  ${surface} [rs]: PASS ${report.totals.pass} FAIL ${report.totals.fail}`);
  }

  for (const [surface, testee] of Object.entries(GO_TESTEES)) {
    const golden = HARNESS_SURFACES.find((h) => h.surface === surface)?.golden;
    if (!golden) continue;
    const out = `${OUT_DIR}/${surface}.go.json`;
    spawnSync("bun", ["harness/run.ts", golden, testee, out], { encoding: "utf8", timeout: 600_000 });
    if (!existsSync(out)) {
      console.warn(`  ${surface} [go]: no report — dockerized go measurement unavailable on this machine`);
      continue;
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    console.log(`  ${surface} [go]: PASS ${report.totals.pass} FAIL ${report.totals.fail}`);
  }

  // ── surface-alerts clearing (W-ALARM.3, ratified design): this run measured
  // the CURRENT golden corpus by construction, so a zero-fail report written
  // in this pass is fresh evidence of alignment. An awaiting entry clears only
  // when EVERY language (py/cs/rs) is green-or-not-owed — designed-red never
  // clears (the ratification covered the cases that existed when written,
  // never the evolved corpus). Green requires the full canonical census
  // measured — a short-count green would be a lie.
  try {
    const alertsPath = "registry/surface-alerts.json";
    if (existsSync(alertsPath)) {
      const { applyMeasurements } = await import("./lib/surface-alerts.ts");
      const alerts = JSON.parse(readFileSync(alertsPath, "utf8"));
      const expectations = existsSync("registry/expectations.json")
        ? JSON.parse(readFileSync("registry/expectations.json", "utf8"))
        : { languages: { py: { surfaces: {} }, cs: { surfaces: {} }, rs: { surfaces: {} } } };
      const registryCases = JSON.parse(readFileSync("registry/test-cases.json", "utf8")) as { cases: { surface: string }[] };
      const census = new Map<string, number>();
      for (const c of registryCases.cases) census.set(c.surface, (census.get(c.surface) ?? 0) + 1);
      const green: Record<string, string[]> = {};
      const langTables: [string, Record<string, string>][] = [
        ["py", PY_TESTEES],
        ["cs", CS_TESTEES],
        ["rs", RS_TESTEES],
      ];
      for (const [lang, table] of langTables) {
        for (const surface of Object.keys(table)) {
          const p = `${OUT_DIR}/${surface}.${lang}.json`;
          if (!existsSync(p)) continue;
          const rep = JSON.parse(readFileSync(p, "utf8")) as { totals: { pass: number; fail: number } };
          const total = census.get(surface) ?? 0;
          if (rep.totals.fail === 0 && rep.totals.pass === total && total > 0) {
            if (!green[surface]) green[surface] = [];
            green[surface].push(lang);
          }
        }
      }
      const next = applyMeasurements({ alerts, green, languages: ["py", "cs", "rs"], expectations, now: new Date().toISOString() });
      const newlyAligned = next.alerts.filter(
        (a: { status: string; surface: string }, i: number) => a.status === "aligned" && alerts.alerts[i]?.status === "awaiting-alignment",
      );
      if (newlyAligned.length > 0 || JSON.stringify(next) !== JSON.stringify(alerts)) {
        writeFileSync(alertsPath, `${JSON.stringify(next, null, 2)}\n`);
        for (const a of newlyAligned) console.log(`  surface-alerts: ${a.surface} ALIGNED — measured green/not-owed across py/cs/rs on the current corpus`);
      }
    }
  } catch (e) {
    console.warn(`  surface-alerts clearing failed (the matrix emission is unaffected) — ${String(e).slice(0, 160)}`);
  }
}

// ── phase 2: deterministic emission from the reports ────────────────────────
interface Report {
  started_at?: string;
  totals: { pass: number; fail: number };
  cases: { id: string; verdict: string }[];
}

const registry = JSON.parse(readFileSync("registry/test-cases.json", "utf8")) as {
  cases: { name: string; surface: string; kind: string; negative: boolean }[];
};
const manifest = JSON.parse(readFileSync("spec/manifest.json", "utf8")) as {
  surfaces: { surface: string }[];
};

// fixed row order: manifest order is the registered surface order — stable,
// never alphabetical noise
const surfaceOrder = manifest.surfaces.map((s) => s.surface);

const reports = new Map<string, Report>();
for (const h of HARNESS_SURFACES) {
  const p = `${OUT_DIR}/${h.surface}.json`;
  if (!existsSync(p)) {
    console.error(`missing harness report ${p} — run bun run compliance:update (without --emit-only)`);
    process.exit(1);
  }
  reports.set(h.surface, JSON.parse(readFileSync(p, "utf8")) as Report);
}

// optional per-language reports — presence IS the measurement boundary:
// a surface fills a language column only if a real execution report exists
const pyReports = new Map<string, Report>();
for (const surface of Object.keys(PY_TESTEES)) {
  const p = `${OUT_DIR}/${surface}.py.json`;
  if (existsSync(p)) pyReports.set(surface, JSON.parse(readFileSync(p, "utf8")) as Report);
}
const csReports = new Map<string, Report>();
for (const surface of Object.keys(CS_TESTEES)) {
  const p = `${OUT_DIR}/${surface}.cs.json`;
  if (existsSync(p)) csReports.set(surface, JSON.parse(readFileSync(p, "utf8")) as Report);
}
const rsReports = new Map<string, Report>();
for (const surface of Object.keys(RS_TESTEES)) {
  const p = `${OUT_DIR}/${surface}.rs.json`;
  if (existsSync(p)) rsReports.set(surface, JSON.parse(readFileSync(p, "utf8")) as Report);
}

const goReports = new Map<string, Report>();
for (const surface of Object.keys(GO_TESTEES)) {
  const p = `${OUT_DIR}/${surface}.go.json`;
  if (existsSync(p)) goReports.set(surface, JSON.parse(readFileSync(p, "utf8")) as Report);
}

const surfaces: unknown[] = [];
for (const surface of surfaceOrder) {
  const report = reports.get(surface) ?? null;
  const byId = new Map((report?.cases ?? []).map((c) => [c.id, c.verdict]));
  const pyReport = pyReports.get(surface) ?? null;
  const pyById = new Map((pyReport?.cases ?? []).map((c) => [c.id, c.verdict]));
  const csReport = csReports.get(surface) ?? null;
  const csById = new Map((csReport?.cases ?? []).map((c) => [c.id, c.verdict]));
  const rsReport = rsReports.get(surface) ?? null;
  const rsById = new Map((rsReport?.cases ?? []).map((c) => [c.id, c.verdict]));
  const goReport = goReports.get(surface) ?? null;
  const goById = new Map((goReport?.cases ?? []).map((c) => [c.id, c.verdict]));
  const cases = registry.cases
    .filter((c) => c.surface === surface)
    .map((c) => {
      const caseId = c.name.slice(surface.length + 1);
      const verdict = byId.get(caseId);
      const ts = verdict === undefined ? null : verdict === "pass";
      const pyVerdict = pyById.get(caseId);
      const py = pyVerdict === undefined ? null : pyVerdict === "pass";
      const csVerdict = csById.get(caseId);
      const cs = csVerdict === undefined ? null : csVerdict === "pass";
      const rsVerdict = rsById.get(caseId);
      const rs = rsVerdict === undefined ? null : rsVerdict === "pass";
      const goVerdict = goById.get(caseId);
      const go = goVerdict === undefined ? null : goVerdict === "pass";
      return { name: c.name, ts, py, cs, rs, go };
    });
  surfaces.push({
    surface,
    measured_at: report?.started_at ?? null,
    totals: report ? { pass: report.totals.pass, fail: report.totals.fail } : null,
    measured_at_py: pyReport?.started_at ?? null,
    totals_py: pyReport ? { pass: pyReport.totals.pass, fail: pyReport.totals.fail } : null,
    measured_at_cs: csReport?.started_at ?? null,
    totals_cs: csReport ? { pass: csReport.totals.pass, fail: csReport.totals.fail } : null,
    measured_at_rs: rsReport?.started_at ?? null,
    totals_rs: rsReport ? { pass: rsReport.totals.pass, fail: rsReport.totals.fail } : null,
    measured_at_go: goReport?.started_at ?? null,
    totals_go: goReport ? { pass: goReport.totals.pass, fail: goReport.totals.fail } : null,
    cases,
  });
}

const matrix = {
  matrix_version: 1,
  generated_by: "tools/build-compliance.ts — machine-generated from real harness executions in harness/out/compliance/; never hand-edited (DR-6, local ratified form M1.8)",
  semantics: "cells: '+' conforming by harness execution, '-' measured and failing, blank unknown/unmeasured — blank is an honest statement, never a forgotten one",
  surfaces,
};

// ── matrix.md — the public scoreboard ───────────────────────────────────────
const lines: string[] = [];
lines.push("# Compliance Matrix");
lines.push("");
lines.push("machine-generated by `tools/build-compliance.ts` from real harness executions — **never hand-edited**.");
lines.push("Regenerate with `bun run compliance:update` (executes the harness fresh; migration-outcomes needs the dev-machine live PG).");
lines.push("");
lines.push("cells: `+` conforming by harness execution · `-` measured and failing · blank = unknown/unmeasured — blank is an honest statement, never a forgotten one.");
lines.push("");
lines.push("| surface | ts | py | cs | rs | go |");
lines.push("| --- | --- | --- | --- | --- | --- |");
for (const s of surfaces as { surface: string; totals: { pass: number; fail: number } | null; totals_py: { pass: number; fail: number } | null; totals_cs: { pass: number; fail: number } | null; totals_rs: { pass: number; fail: number } | null; totals_go: { pass: number; fail: number } | null; measured_at: string | null }[]) {
  let tsCell = "";
  if (s.totals) tsCell = s.totals.fail === 0 ? "+" : "-";
  let pyCell = "";
  if (s.totals_py) pyCell = s.totals_py.fail === 0 ? "+" : "-";
  let csCell = "";
  if (s.totals_cs) csCell = s.totals_cs.fail === 0 ? "+" : "-";
  let rsCell = "";
  if (s.totals_rs) rsCell = s.totals_rs.fail === 0 ? "+" : "-";
  let goCell = "";
  if (s.totals_go) goCell = s.totals_go.fail === 0 ? "+" : "-";
  lines.push(`| ${s.surface} | ${tsCell} | ${pyCell} | ${csCell} | ${rsCell} | ${goCell} |`);
}
lines.push("");
lines.push("## Honest notes");
lines.push("");
// WP5 evolution note: type-mapping is now measured for ts AND py — the
// harness op was the missing piece; extraction fidelity was never execution.
// (Historical honesty note removed — the surface is measured now.)
{
  const pyMeasured = (surfaces as { surface: string; totals_py: unknown }[]).filter((s) => s.totals_py).map((s) => s.surface);
  if (pyMeasured.length === 0) {
    lines.push("- **py/cs/rs are blank everywhere**: no native testee has ever been measured. Blank means unknown — never assumed green, never assumed red.");
  } else {
    const csMeasured = (surfaces as { surface: string; totals_cs: unknown }[]).filter((s) => s.totals_cs).map((s) => s.surface);
    const csNote = csMeasured.length === 0 ? "all cs cells are blank" : `cs is measured only where a containerized testee exists (currently: ${csMeasured.join(", ")}); every other cs cell is blank`;
    const rsMeasured = (surfaces as { surface: string; totals_rs: unknown }[]).filter((s) => s.totals_rs).map((s) => s.surface);
    const rsNote = rsMeasured.length === 0 ? "all rs cells are blank" : `rs is measured only where a containerized testee exists (currently: ${rsMeasured.join(", ")}); every other rs cell is blank`;
    const goMeasured = (surfaces as { surface: string; totals_go: unknown }[]).filter((s) => s.totals_go).map((s) => s.surface);
    const goNote = goMeasured.length === 0 ? "all go cells are blank" : `go is measured only where a containerized testee exists (currently: ${goMeasured.join(", ")}); every other go cell is blank`;
    lines.push(`- **py is measured only where a native python testee exists** (currently: ${pyMeasured.join(", ")}); every other py cell is blank, ${csNote}, ${rsNote}, and ${goNote} — unknown, never assumed green, never assumed red.`);
  }
}
lines.push("- per-case detail, per-surface measurement timestamps and totals live in `matrix.json` (same generation, same oracle).");
lines.push("");

// ── the write boundary — emit-only is a READ-ONLY oracle since the
//    corrosion lesson of 2026-12-29: in a lane whose foreign reports are
//    absent or stale (mid-migration constellations), rewriting the committed
//    matrix from local partial evidence fabricates red cells wholesale —
//    804 cases cs/rs corroded true→false in one measured suite run. The
//    oracle therefore computes the bytes, compares, and never writes: drift
//    is a verdict, never a silent rewrite. Legitimate regeneration is the
//    full mode below (compliance:update) — fresh measurements first, then
//    the write. ────────────────────────────────────────────────────────────
const jsonBytes = JSON.stringify(matrix, null, 2) + "\n";
const mdBytes = lines.join("\n");
if (emitOnly) {
  let drift = false;
  const curJson = existsSync("compliance/matrix.json") ? readFileSync("compliance/matrix.json", "utf8") : null;
  const curMd = existsSync("compliance/matrix.md") ? readFileSync("compliance/matrix.md", "utf8") : null;
  if (curJson !== jsonBytes) {
    console.error("emit-only drift: compliance/matrix.json regeneration would change bytes — never written (read-only oracle). Restore/realign through the governed path, never through local emission in partial lanes.");
    drift = true;
  }
  if (curMd !== mdBytes) {
    console.error("emit-only drift: compliance/matrix.md regeneration would change bytes — never written (read-only oracle).");
    drift = true;
  }
  if (drift) process.exit(1);
  console.log(`emit-only oracle: matrix byte-identical across ${surfaceOrder.length} surfaces — zero writes`);
  process.exit(0);
}
mkdirSync("compliance", { recursive: true });
writeFileSync("compliance/matrix.json", jsonBytes);
writeFileSync("compliance/matrix.md", mdBytes);
console.log(`compliance matrix emitted: ${surfaceOrder.length} surfaces × 5 languages`);
