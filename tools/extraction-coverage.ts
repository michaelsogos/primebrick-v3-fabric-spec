/**
 * extraction-coverage — the single source of truth for WHICH surfaces the
 * freshness gate re-runs and HOW they are scheduled (wave D3-spirit,
 * user-ratified 2026-12-31: the gate covers the whole contractual plane).
 *
 * Lane physics — measured, never assumed:
 *  - W: extractors sharing the pg schema `fabric_spec_write` (write-fixture
 *    makePool/resetWriteSchema — DROP SCHEMA CASCADE races if parallel) MUST
 *    serialize. Chain cost ~52s (write-modes-runtime 13.7, write-path 12.8,
 *    entity-list-composition 11.8, read-path 10.7 measured 2026-12-31).
 *  - N: extractors driving live NATS (boot-orchestration boots real services
 *    against the fleet bus) serialize out of caution — subject collisions
 *    are unknowable statically. Chain cost ~52s (boot-orchestration 43.6).
 *  - S0: entity-meta's extractor also writes the ext-json golden — the pair
 *    serializes to exclude the write overlap. Cost ~2s.
 *  - P: everything else — file-pure extractors, own-schema pg users
 *    (fabric_spec_mig/fle_era/fle_qp/vault/cache), ephemeral-port server
 *    boots (port 0) — fully parallel. Wall cost ~12s.
 * Gate runtime ~= max(W, N, P) + S0 + invariants ~= 60s (measured target),
 * down from ~182s fully sequential.
 */
export interface CoverageEntry {
  surface: string; // manifest-canonical surface name
  tool: string;
  lane: "S0" | "W" | "N" | "P";
}

export const COVERAGE: readonly CoverageEntry[] = [
  // S0 — write-overlap serial pair: meta writes golden/ext-json too
  { surface: "ext-json", tool: "tools/extract-ext-json.ts", lane: "S0" },
  { surface: "entity-meta", tool: "tools/extract-meta.ts", lane: "S0" },
  // W — fabric_spec_write serial chain
  { surface: "entity-list-composition", tool: "tools/extract-entity-list-composition.ts", lane: "W" },
  { surface: "read-path", tool: "tools/extract-read-path.ts", lane: "W" },
  { surface: "ref-display-joins", tool: "tools/extract-ref-display-joins.ts", lane: "W" },
  { surface: "sequence-runtime", tool: "tools/extract-sequence-runtime.ts", lane: "W" },
  { surface: "write-modes-runtime", tool: "tools/extract-write-modes-runtime.ts", lane: "W" },
  { surface: "write-path", tool: "tools/extract-write-path.ts", lane: "W" },
  // N — live-NATS serial chain
  { surface: "boot-orchestration", tool: "tools/extract-boot-orchestration.ts", lane: "N" },
  { surface: "config-resolution", tool: "tools/extract-config-resolution.ts", lane: "N" },
  { surface: "service-lifecycle", tool: "tools/extract-service-lifecycle.ts", lane: "N" },
  // P — parallel-safe: file-pure, own-schema pg, ephemeral-port boots
  { surface: "entity-authoring-parity", tool: "tools/extract-authoring-parity.ts", lane: "P" },
  { surface: "fabric-crypto", tool: "tools/extract-crypto.ts", lane: "P" },
  { surface: "signature-ed25519", tool: "tools/extract-signature-ed25519.ts", lane: "P" },
  { surface: "canonical-json", tool: "tools/extract-canonical-json.ts", lane: "P" },
  { surface: "brick-certification", tool: "tools/extract-brick-certification.ts", lane: "P" },
  { surface: "type-mapping", tool: "tools/extract-type-mapping.ts", lane: "P" },
  { surface: "sql-generation", tool: "tools/extract-sql.ts", lane: "P" },
  { surface: "http-crud", tool: "tools/extract-http.ts", lane: "P" },
  { surface: "migration-outcomes", tool: "tools/extract-migrations.ts", lane: "P" },
  { surface: "field-value-validation", tool: "tools/extract-field-value-validation.ts", lane: "P" },
  { surface: "auth-gateway-identity", tool: "tools/extract-auth-gateway-identity.ts", lane: "P" },
  { surface: "route-apikey-auth", tool: "tools/extract-route-apikey-auth.ts", lane: "P" },
  { surface: "route-auth-rbac", tool: "tools/extract-route-auth-rbac.ts", lane: "P" },
  { surface: "route-mfa-stepup", tool: "tools/extract-route-mfa-stepup.ts", lane: "P" },
  { surface: "http-provenance", tool: "tools/extract-http-provenance.ts", lane: "P" },
  { surface: "cache-runtime", tool: "tools/extract-cache-runtime.ts", lane: "P" },
  { surface: "dal-error-mapping", tool: "tools/extract-dal-error-mapping.ts", lane: "P" },
  { surface: "entity-crud-core", tool: "tools/extract-entity-crud-core.ts", lane: "P" },
  { surface: "entity-export-engine", tool: "tools/extract-entity-export-engine.ts", lane: "P" },
  { surface: "entity-extended-ops", tool: "tools/extract-entity-extended-ops.ts", lane: "P" },
  { surface: "entity-meta-derivation", tool: "tools/extract-entity-meta-derivation.ts", lane: "P" },
  { surface: "entity-meta-merge", tool: "tools/extract-entity-meta-merge.ts", lane: "P" },
  { surface: "fle-erasure", tool: "tools/extract-fle-erasure.ts", lane: "P" },
  { surface: "fle-query-plane", tool: "tools/extract-fle-query-plane.ts", lane: "P" },
  { surface: "http-server-boot", tool: "tools/extract-http-server-boot.ts", lane: "P" },
  { surface: "iana-pair-validation", tool: "tools/extract-iana-pair-validation.ts", lane: "P" },
  { surface: "logger-format", tool: "tools/extract-logger-format.ts", lane: "P" },
  { surface: "message-key-provider", tool: "tools/extract-message-key-provider.ts", lane: "P" },
  { surface: "microservice-boot-env", tool: "tools/extract-microservice-boot-env.ts", lane: "P" },
  { surface: "nav-derivation", tool: "tools/extract-nav-derivation.ts", lane: "P" },
  { surface: "route-sse-stream", tool: "tools/extract-route-sse-stream.ts", lane: "P" },
  { surface: "route-traffic-enforcement", tool: "tools/extract-route-traffic.ts", lane: "P" },
  { surface: "rpc-route-dispatch", tool: "tools/extract-rpc-route-dispatch.ts", lane: "P" },
  { surface: "schema-ddl-generation", tool: "tools/extract-schema-ddl-generation.ts", lane: "P" },
  { surface: "schema-diff-evolution", tool: "tools/extract-schema-diff-evolution.ts", lane: "P" },
  { surface: "schema-domain", tool: "tools/extract-schema-domain.ts", lane: "P" },
  { surface: "secret-vault-reader", tool: "tools/extract-secret-vault-reader.ts", lane: "P" },
  { surface: "service-routes-composition", tool: "tools/extract-service-routes-composition.ts", lane: "P" },
];

/**
 * Documented exemptions — a surface here is NOT re-run by the gate, and the
 * reason is part of the contract. An undocumented hole is the exact defect
 * class this wave exists to close: exemption is a decision, never a silence.
 */
export const EXEMPT: Readonly<Record<string, string>> = {
  events:
    "extractor deterministic (byte-identical re-extraction verified 2026-12-31) but runtime ~4min " +
    "(completes between 180s and 300s measured) — it shares fabric_spec_write so it cannot parallelize " +
    "with the W chain, and serial inclusion would dominate the whole gate (~5min). Exempt until the " +
    "owning lane redesigns the extractor for speed or schema isolation; its golden freshness is " +
    "verifiable manually via bun tools/extract-events.ts.",
};
