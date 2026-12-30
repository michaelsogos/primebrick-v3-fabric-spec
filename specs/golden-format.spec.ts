/**
 * golden-format — end-user contract for the frozen golden format + manifest (M1.5).
 * End user: the polyglot implementer who reads spec/golden-format.md and
 * spec/manifest.json to learn WHAT to implement, AT WHICH version, how the
 * cases are shaped, what is volatile (nothing), and how conformance compares.
 * Persistent spec — never a throwaway probe (docs/ai/workflow.md).
 */
import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const FORMAT = "spec/golden-format.md";
const MANIFEST = "spec/manifest.json";
const GOLDENS = [
  "golden/ext-json/vectors.json",
  "golden/crypto/vectors.json",
  "golden/meta/test_item.json",
  "golden/sql/vectors.json",
];

const formatDoc = existsSync(FORMAT) ? read(FORMAT) : "";
const manifest = existsSync(MANIFEST) ? JSON.parse(read(MANIFEST)) : null;

describe("spec/golden-format.md exists as a versioned RFC2119 frozen contract", () => {
  it("exists, declares a format version, and interprets RFC2119 keywords", () => {
    expect(existsSync(FORMAT)).toBe(true);
    expect(formatDoc).toMatch(/Specification version:\s*\d+\.\d+\.\d+/);
    expect(formatDoc).toMatch(/RFC2119/);
    expect(formatDoc).toMatch(/\bMUST\b/);
  });

  it("carries the mandatory sections an implementer needs", () => {
    for (const section of [
      "envelope",
      "id namespace",
      "format version",
      "spec version",
      "Tagged Descriptor",
      "schema registry",
      "deterministic",
      "oracle",
      "comparison",
      "manifest",
      "Non-Goals",
    ]) {
      expect(formatDoc.toLowerCase()).toContain(section.toLowerCase());
    }
  });

  it("prescribes the observable rules with MUST-level clauses", () => {
    expect(formatDoc).toMatch(/MUST NOT be hand-edited/);
    expect(formatDoc).toMatch(/extraction output/i);
    expect(formatDoc).toMatch(/byte-identical/);
    expect(formatDoc).toMatch(/MUST carry the fields `surface`/);
    expect(formatDoc).toMatch(/`category\/case-name`/);
    expect(formatDoc).toMatch(/MUST NOT contain timestamps/);
  });

  it("documents the error_prefix capture limit honestly", () => {
    expect(formatDoc).toMatch(/error_prefix/);
    expect(formatDoc).toMatch(/60 characters|60 chars|first 60/);
  });
});

describe("spec/manifest.json is the machine-readable entry point", () => {
  it("exists, parses, declares manifest_version, covers exactly the existing surfaces", () => {
    expect(manifest).not.toBeNull();
    expect(manifest.manifest_version).toBe(1);
    const names = manifest.surfaces.map((s: { surface: string }) => s.surface).sort();
    expect(names).toEqual(["entity-meta", "ext-json", "fabric-crypto", "http-crud", "migration-outcomes", "sql-generation", "type-mapping", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-list-composition", "entity-meta-merge", "nav-derivation", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format", "http-provenance", "entity-meta-derivation", "schema-ddl-generation", "write-modes-runtime", "ref-display-joins", "iana-pair-validation", "sequence-runtime", "cache-runtime", "entity-authoring-parity", "dal-error-mapping", "fle-query-plane", "fle-erasure", "field-value-validation", "schema-diff-evolution", "signature-ed25519"].sort());
  });

  it("every declared surface points at real files and truthful content", () => {
    for (const s of manifest.surfaces) {
      expect(existsSync(s.golden), `${s.surface} golden missing at ${s.golden}`).toBe(true);
      expect(["vector-corpus", "snapshot"]).toContain(s.kind);
      const golden = JSON.parse(read(s.golden));
      expect(golden.surface).toBe(s.surface);
      expect(golden.version).toBe(s.golden_format_version);
      if (s.spec_chapter !== null) {
        expect(existsSync(s.spec_chapter), `${s.surface} chapter missing`).toBe(true);
      }
      if (s.kind === "vector-corpus" && s.counts) {
        for (const [section, n] of Object.entries(s.counts)) {
          expect(
            Array.isArray(golden[section]) ? golden[section].length : -1,
            `${s.surface}.${section} count mismatch`,
          ).toBe(n);
        }
      }
    }
  });

  it("chapter coherence: manifest spec_version matches the version declared in spec/ext-json.md", () => {
    const ext = manifest.surfaces.find((s: { surface: string }) => s.surface === "ext-json");
    const chapter = read("spec/ext-json.md");
    const m = chapter.match(/Specification version:\s*(\d+\.\d+\.\d+)/);
    expect(m).not.toBeNull();
    expect(ext.spec_version).toBe(m![1]);
  });
});

describe("every golden validates against the frozen envelope", () => {
  it("carries surface, version (integer), generated_by — and NO timestamp fields", () => {
    for (const g of GOLDENS) {
      const parsed = JSON.parse(read(g));
      expect(typeof parsed.surface, g).toBe("string");
      expect(Number.isInteger(parsed.version), g).toBe(true);
      expect(typeof parsed.generated_by, g).toBe("string");
      expect(read(g).includes('"generated_at"'), `${g} still carries generated_at`).toBe(false);
    }
  });

  it("extraction is a pure function: envelope carries no volatile field of any kind", () => {
    for (const g of GOLDENS) {
      const keys = Object.keys(JSON.parse(read(g)));
      for (const k of keys) {
        expect(k, `${g} carries volatile-looking key ${k}`).not.toMatch(/_at$|timestamp|date/i);
      }
    }
  });
});

describe("case id namespace is uniform across every vector-corpus surface", () => {
  it("all case ids match lowercase category/case-name", () => {
    const re = /^[a-z0-9-]+\/[a-z0-9-]+$/;
    const v = JSON.parse(read("golden/ext-json/vectors.json"));
    const c = JSON.parse(read("golden/crypto/vectors.json"));
    const s = JSON.parse(read("golden/sql/vectors.json"));
    const ids = [
      ...v.ser, ...v.des, ...v.neg,
      ...c.key_derivation, ...c.seal_fixed_iv, ...c.neg,
      ...s.cases,
    ].map((x: { id: string }) => x.id);
    expect(ids.length).toBeGreaterThanOrEqual(64);
    for (const id of ids) expect(re.test(id), `id violates namespace: ${id}`).toBe(true);
  });
});

describe("the format document cites real vector ids — anti-drift", () => {
  it("every backticked ser/des/neg/derive/seal id cited in golden-format.md exists in the goldens", () => {
    const v = JSON.parse(read("golden/ext-json/vectors.json"));
    const c = JSON.parse(read("golden/crypto/vectors.json"));
    const realIds = new Set([
      ...v.ser, ...v.des, ...v.neg,
      ...c.key_derivation, ...c.seal_fixed_iv, ...c.neg,
    ].map((x: { id: string }) => x.id));
    const cited = [...formatDoc.matchAll(/`((?:ser|des|neg|derive|seal)\/[a-z0-9-]+)`/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThanOrEqual(4);
    for (const id of cited) expect(realIds.has(id), `cited id missing from goldens: ${id}`).toBe(true);
  });
});
