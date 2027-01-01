/**
 * m3-exit-gate.spec.ts — M3 exit review END-USER contract (M3.4).
 * End user: the WS2 Python implementer consuming the spec on day one.
 * This spec is the executable form of acceptance §7.3: the artifacts exist
 * INDIVIDUALLY (per-artifact specs cover that) — here the INTEGRATED
 * consumability is verified as the consumer experiences it. Persistent spec.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

describe("acceptance §7.3 — compliance matrix published, ts column green", () => {
  test("matrix.md and matrix.json exist", () => {
    expect(existsSync("compliance/matrix.md")).toBe(true);
    expect(existsSync("compliance/matrix.json")).toBe(true);
  });

  test("ts column is green exactly on the executed surfaces declared in the manifest — honest blank elsewhere (W4: http-provenance joined)", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    // ts-green surfaces derive from the canonical manifest — every registered
    // surface is harness-executed for the reference; hardcoding the list here
    // duplicated truth and silently lagged the surface census (W1 governance)
    const green = (JSON.parse(readFileSync("spec/manifest.json", "utf8")).surfaces as { surface: string }[]).map((s) => s.surface);
    const PY_EXPECT = (JSON.parse(readFileSync("registry/expectations.json", "utf8")) as { languages: { py: { surfaces: Record<string, { verdict: string }> } } }).languages.py.surfaces;
    const bySurface = new Map(matrix.surfaces.map((s: any) => [s.surface, s]));
    for (const surface of green) {
      const s: any = bySurface.get(surface);
      expect(s, `${surface} present in matrix`).toBeTruthy();
      // green means: every case measured ts-pass, zero fails
      expect(s.totals.fail, `${surface} zero fails`).toBe(0);
      expect(s.cases.length, `${surface} cases measured`).toBeGreaterThan(0);
      for (const c of s.cases) {
        expect(c.ts, `${surface}/${c.name} ts pass`).toBe(true);
      }
    }
    // WP5 evolution: the harness op exists now — type-mapping is measured
    // green for the reference AND for python, never assumed. The historical
    // honest-blank assertion is retired because reality advanced.
    const tm: any = bySurface.get("type-mapping");
    for (const c of tm?.cases ?? []) {
      expect(c.ts === true, "type-mapping carries the measured reference truth (WP5)").toBe(true);
    }
    // unmeasured languages are unknown everywhere — never presumed.
    // WP1.a evolution (2026-12-13): py is MEASURED on ext-json — the first
    // native conformance execution. Blank doctrine unchanged everywhere else:
    // rs null on every case, py null outside the measured surface.
    // CS-W02 evolution (ratified, build-compliance.ts CS_TESTEES): cs is
    // container-measured on the ratified surfaces — null only outside them.
    // CS-W03 batch-12: entity-meta-derivation joins (66/66 byte-exact).
    const CS_MEASURED = new Set(["ext-json", "fabric-crypto", "type-mapping", "schema-domain", "entity-meta-derivation"]); // kept in sync with compliance-matrix.spec.ts CS_MEASURED_SURFACES
    // RS-W02/W03 evolution (ratified, same registration-after-the-fact
    // doctrine): rs is container-measured on ext-json and fabric-crypto —
    // null only outside them, the cs honesty shape mirrored exactly.
    const RS_MEASURED = new Set(["ext-json", "fabric-crypto", "canonical-json", "signature-ed25519", "brick-certification", "type-mapping", "sql-generation", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "http-server-boot", "rpc-route-dispatch", "route-apikey-auth", "auth-gateway-identity", "route-auth-rbac", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-list-composition", "entity-meta-merge", "nav-derivation", "entity-authoring-parity", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format", "http-provenance", "dal-error-mapping", "entity-meta-derivation", "schema-ddl-generation", "write-modes-runtime", "ref-display-joins", "iana-pair-validation", "sequence-runtime", "cache-runtime", "field-value-validation", "fle-erasure", "http-crud", "fle-query-plane", "schema-diff-evolution", "entity-export-engine", "config-resolution", "service-routes-composition"]); // kept in sync with compliance-matrix.spec.ts RS_MEASURED_SURFACES
    for (const s of matrix.surfaces) {
      for (const c of s.cases) {
        if (RS_MEASURED.has(s.surface)) {
          expect(c.rs === true, `${c.name}/rs must carry the measured truth on the ratified container surfaces`).toBe(true);
        } else {
          expect(c.rs == null, `${c.name}/rs must be blank`).toBe(true);
        }
        if (CS_MEASURED.has(s.surface)) {
          expect(c.cs !== null, `${c.name}/cs must be MEASURED — never blank on the ratified container surfaces`).toBe(true);
        } else {
          expect(c.cs == null, `${c.name}/cs must be blank`).toBe(true);
        }
        const pyExpect = PY_EXPECT[s.surface];
        if (pyExpect?.verdict === "green") {
          expect(c.py === true, `${c.name}/py must carry the measured truth (WP1.a/b, WP2)`).toBe(true);
        } else if (pyExpect?.verdict === "designed-red") {
          // measured and recorded, never blank — the wave implementation is pending
          expect(c.py !== null, `${c.name}/py designed-red must be MEASURED — never blank`).toBe(true);
        } else {
          expect(c.py == null, `${c.name}/py must be blank — no native testee exists`).toBe(true);
        }
      }
    }
  });
});

describe("acceptance §7.3 — divergence registry with first py/cs chapters", () => {
  test("nine mandated chapters exist", () => {
    const chapters = [
      "integers-and-bigint", "object-key-order", "decimal-and-scale", "crypto-primitives",
      "pg-driver-error-text", "timestamp-and-timezone", "recording-client-contract",
      "python-runtime-behavior", "why-not-industry-default",
    ];
    for (const c of chapters) {
      expect(existsSync(`registry/divergence/${c}.md`), `missing ${c}`).toBe(true);
    }
  });

  test("the registry README points the consumer to the divergence chapters", () => {
    const readme = readFileSync("registry/README.md", "utf8");
    expect(readme).toMatch(/divergence/i);
  });
});

describe("integrated consumability — the WS2 day-one path", () => {
  test("canonical test names cover every matrix surface — registry and matrix agree", () => {
    const registry = JSON.parse(readFileSync("registry/test-cases.json", "utf8"));
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const registrySurfaces = new Set(registry.cases.map((t: any) => t.surface));
    for (const s of matrix.surfaces) {
      expect(registrySurfaces.has(s.surface), `surface ${s.surface} in matrix but not in registry`).toBe(true);
    }
  });

  test("failure lists py/cs exist and are empty — honest blank, never measured", () => {
    for (const lang of ["py", "cs"]) {
      const path = join("registry", "failure-lists", `${lang}.json`);
      expect(existsSync(path), `missing failure list ${lang}`).toBe(true);
      const list = JSON.parse(readFileSync(path, "utf8"));
      const entries = Array.isArray(list) ? list : (list.failures ?? list.tests ?? []);
      expect(entries, `${lang} failure list must be empty — the language was never measured`).toHaveLength(0);
    }
  });

  test("the spec carries a semver v0.x version — consumability is versioned (RP7)", () => {
    const manifest = JSON.parse(readFileSync("spec/manifest.json", "utf8"));
    expect(manifest.version, "spec/manifest.json must declare a version").toMatch(/^0\.\d+\.\d+$/);
  });

  test("the repository README guides the consumer to matrix, registry and chapters", () => {
    const readme = readFileSync("README.md", "utf8");
    expect(readme).toMatch(/compliance\/matrix\.md|matrix\.md/);
    expect(readme).toMatch(/registry/);
  });
});
