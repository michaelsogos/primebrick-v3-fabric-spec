/**
 * compliance-matrix.spec.ts — compliance matrix END-USER contract (M3.2).
 * End users: (a) the auditor who reads compliance/matrix.md — the public
 * scoreboard of who conforms to what; (b) the porter who reads
 * compliance/matrix.json for per-case detail; (c) the program itself, whose
 * DR-6 doctrine is that the matrix is machine-generated from real harness
 * executions and NEVER hand-edited — blank means honestly unknown, never
 * forgotten. Persistent spec.
 *
 * Matrix semantics (OTel format, DR-6): rows = surfaces (feature rows),
 * columns = languages (ts/py/cs/rs). Cell "+" = conforming by harness
 * execution, blank = unknown/unmeasured. The ts column is green ONLY where
 * the harness actually executes.
 * ts cell is honestly blank too: extraction fidelity is not conformance.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const MATRIX_MD = "compliance/matrix.md";
const MATRIX_JSON = "compliance/matrix.json";

// Python conformance expectations derive from TWO independent canonical
// sources, never hardcoded in this spec (W1 governance evolution 2026-12-16):
//   registry/expectations.json (languages.py) — the DECLARED verdict per measured
//     surface: green (every case passes) or designed-red (the tribunal must
//     still condemn — implementation is a ratified pending wave; the note
//     carries the wave). A designed-red surface going all-green fails this
//     oracle until the expectation flips; a green surface drifting red fails
//     immediately. Both directions are enforcement, never noise.
//   spec/manifest.json counts — the per-surface case census, itself verified
//     against the golden corpora by golden-format.spec.ts.
// Hardcoding either here would duplicate truth and drift silently.
interface PyExpectation { verdict: "green" | "designed-red"; note?: string }
const PY_EXPECTATIONS = (JSON.parse(readFileSync("registry/expectations.json", "utf8")) as { languages: { py: { surfaces: Record<string, PyExpectation> } } }).languages.py.surfaces;
// census source: registry/test-cases.json — the canonical logical census,
// machine-generated from the golden corpora with harness semantics baked in
// (crypto open-roundtrip replays count as logical cases; snapshot surfaces
// count one). The manifest counts block is golden-SECTION metadata with a
// different, physical meaning — conflating the two was the governance drift
// this oracle exists to prevent.
const REGISTRY_CASES = (JSON.parse(readFileSync("registry/test-cases.json", "utf8")) as { cases: { surface: string }[] }).cases;
const MANIFEST_COUNTS = new Map<string, number>();
for (const c of REGISTRY_CASES) MANIFEST_COUNTS.set(c.surface, (MANIFEST_COUNTS.get(c.surface) ?? 0) + 1);
const PY_MEASURED_SURFACES = new Set(Object.keys(PY_EXPECTATIONS));
const PY_MEASURED_CASE_COUNTS: Record<string, number> = Object.fromEntries([...PY_MEASURED_SURFACES].map((s) => [s, MANIFEST_COUNTS.get(s) ?? 0]));
const PY_GREEN_SURFACES = new Set([...PY_MEASURED_SURFACES].filter((s) => PY_EXPECTATIONS[s].verdict === "green"));
const PY_DESIGNED_RED_SURFACES = new Set([...PY_MEASURED_SURFACES].filter((s) => PY_EXPECTATIONS[s].verdict === "designed-red"));
// CS-W01: cs is measured exactly where a composite-testee adapter exists AND
// a real containerized execution has passed — registration-after-the-fact
// mirroring build-compliance.ts CS_TESTEES. Everything else stays blank:
// unknown, never assumed.
const CS_MEASURED_SURFACES = new Set(["ext-json", "fabric-crypto", "type-mapping", "schema-domain", "entity-meta-derivation"]);
// RS-W02/RS-W03 registration-after-the-fact (the rust lane's governed
// measurements, matrix cells already ratified on develop): rs is measured
// exactly where a composite-testee adapter exists AND a real containerized
// execution has passed — same doctrine as cs, mirrored surface-for-surface.
// RS-W28 lane-debt repair (2026-12-24): the set had stayed behind at
// RS-W03 while the lane kept measuring and registering — every closeout
// since RS-W04 owed this update and never paid. The set now mirrors the
// regenerated matrix truth exactly: 27 fully-measured surfaces, counts
// derived from matrix.json per-case cells, never hardcoded by memory.
const RS_MEASURED_SURFACES = new Set(["ext-json", "fabric-crypto", "canonical-json", "signature-ed25519", "brick-certification", "type-mapping", "sql-generation", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "http-server-boot", "rpc-route-dispatch", "route-apikey-auth", "auth-gateway-identity", "route-auth-rbac", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-list-composition", "entity-meta-merge", "nav-derivation", "entity-authoring-parity", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format", "http-provenance", "dal-error-mapping", "entity-meta-derivation", "schema-ddl-generation", "write-modes-runtime", "ref-display-joins", "iana-pair-validation", "sequence-runtime", "cache-runtime", "field-value-validation", "fle-erasure", "http-crud", "fle-query-plane", "schema-diff-evolution", "entity-export-engine", "config-resolution", "service-routes-composition"]);
const RS_MEASURED_CASE_COUNTS: Record<string, number> = { "ext-json": 45, "fabric-crypto": 16, "canonical-json": 38, "signature-ed25519": 24, "brick-certification": 18, "type-mapping": 37, "sql-generation": 8, "migration-outcomes": 11, "write-path": 10, "read-path": 17, "events": 6, "schema-domain": 13, "service-lifecycle": 8, "entity-meta": 1, "http-server-boot": 11, "rpc-route-dispatch": 18, "route-apikey-auth": 10, "auth-gateway-identity": 12, "route-auth-rbac": 9, "route-mfa-stepup": 8, "route-sse-stream": 7, "route-traffic-enforcement": 17, "entity-crud-core": 14, "entity-extended-ops": 21, "entity-list-composition": 42, "entity-meta-merge": 17, "nav-derivation": 19, "entity-authoring-parity": 3, "microservice-boot-env": 9, "message-key-provider": 6, "secret-vault-reader": 6, "boot-orchestration": 9, "logger-format": 15, "http-provenance": 25, "dal-error-mapping": 26, "entity-meta-derivation": 66, "schema-ddl-generation": 8, "write-modes-runtime": 13, "ref-display-joins": 7, "iana-pair-validation": 8, "sequence-runtime": 9, "cache-runtime": 8, "field-value-validation": 119, "fle-erasure": 9, "http-crud": 11, "fle-query-plane": 24, "schema-diff-evolution": 12, "entity-export-engine": 35, "config-resolution": 9, "service-routes-composition": 6 };
// CS-W02 MG1 expansion (ratified, build-compliance.ts CS_TESTEES): the oracle
// had stayed behind at CS-W01 — the registration-after-the-fact record now
// matches the real containerized measurements. Counts mirror the canonical census.
const CS_MEASURED_CASE_COUNTS: Record<string, number> = { "ext-json": 45, "fabric-crypto": 16, "type-mapping": 37, "schema-domain": 13, "entity-meta-derivation": 66 };
// GO-W02 — registered after the fact, same doctrine as cs/rs: the 45/45
// containerized execution through the central harness existed before these
// lines did (registration after measurement, never before).
const GO_MEASURED_SURFACES = new Set(["ext-json", "fabric-crypto", "entity-meta-derivation", "entity-authoring-parity", "type-mapping", "sql-generation", "schema-ddl-generation", "schema-diff-evolution", "entity-meta-merge", "schema-domain", "nav-derivation", "dal-error-mapping", "config-resolution", "iana-pair-validation"]);
// Live-deferred by contract (GO-W06): these cases require a live transport
// (PostgreSQL session canonicalization / NATS responder timing) that the
// offline derivation plane does not carry. They are honestly go:null in the
// matrix — never assumed green, never condemned red — and the deferral is
// pinned here so a silent reclassification or an accidental measurement
// cannot hide. When the live wave lands them this set MUST shrink.
const GO_LIVE_DEFERRED_CASES: Record<string, string[]> = {
  "schema-domain": ["schema-domain/connection/session-settings-live", "schema-domain/connection/multi-schema-search-path"],
  "config-resolution": ["config-resolution/shared-config/no-responder-degrades-to-empty", "config-resolution/shared-config/timeout-degrades-to-empty", "config-resolution/shared-config/happy-path-wire-and-shape", "config-resolution/config-changed/broadcast-payload-shape"],
};

const GO_MEASURED_CASE_COUNTS: Record<string, number> = { "ext-json": 45, "fabric-crypto": 16, "entity-meta-derivation": 66, "entity-authoring-parity": 3, "type-mapping": 37, "sql-generation": 8, "schema-ddl-generation": 8, "schema-diff-evolution": 12, "entity-meta-merge": 17, "schema-domain": 11, "nav-derivation": 19, "dal-error-mapping": 26, "config-resolution": 5, "iana-pair-validation": 8 };

interface MatrixJson {
  matrix_version: number;
  generated_by: string;
  semantics: string;
  surfaces: {
    surface: string;
    measured_at: string | null;
    cases: { name: string; ts: boolean | null; py: boolean | null; cs: boolean | null; rs: boolean | null; go: boolean | null }[];
  }[];
}

function loadMatrix(): MatrixJson {
  return JSON.parse(readFileSync(MATRIX_JSON, "utf8")) as MatrixJson;
}

describe("matrix artifacts — exist, machine-generated, schema-valid", () => {
  test("compliance/matrix.md and matrix.json exist with generated-by provenance", () => {
    expect(existsSync(MATRIX_MD), "matrix.md missing — run bun run compliance:update").toBe(true);
    expect(existsSync(MATRIX_JSON), "matrix.json missing").toBe(true);
    const md = readFileSync(MATRIX_MD, "utf8");
    expect(md).toMatch(/machine-generated|machine generated/i);
    expect(md).toMatch(/never hand-edited|never edit/i);
    const m = loadMatrix();
    expect(m.matrix_version).toBe(1);
    expect(typeof m.generated_by).toBe("string");
  });

  test("matrix.json carries the honest semantics declaration — blank is unknown, never forgotten", () => {
    const m = loadMatrix();
    expect(m.semantics).toMatch(/blank/i);
    expect(m.semantics).toMatch(/unknown|unmeasured/i);
  });
});

describe("the OTel table — rows are surfaces, columns are languages", () => {
  test("matrix.md table carries exactly the 41 surfaces as rows and ts/py/cs/rs as columns (wave signature-ed25519: the module-certification cryptographic contract joined)", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    for (const surface of ["ext-json", "fabric-crypto", "signature-ed25519", "type-mapping", "sql-generation", "http-crud", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-list-composition", "entity-meta-merge", "nav-derivation", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format", "http-provenance", "dal-error-mapping", "entity-meta-derivation", "schema-ddl-generation", "schema-diff-evolution", "canonical-json", "brick-certification"]) {
      expect(md.includes(surface), `matrix.md missing row ${surface}`).toBe(true);
    }
    const headerLine = md.split("\n").find((l) => l.includes("ts") && l.includes("py") && l.includes("cs") && l.includes("rs") && l.includes("|"));
    expect(headerLine, "matrix.md missing language column header").toBeTruthy();
  });

  test("ts column is + exactly on the forty-one harness-executed surfaces (wave signature-ed25519: the module-certification cryptographic contract joined)", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    const rowOf = (surface: string) => rows.find((l) => l.includes(surface));
    for (const surface of ["ext-json", "fabric-crypto", "signature-ed25519", "type-mapping", "sql-generation", "http-crud", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-list-composition", "entity-meta-merge", "nav-derivation", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format", "http-provenance", "dal-error-mapping", "entity-meta-derivation", "schema-ddl-generation", "schema-diff-evolution", "canonical-json", "brick-certification"]) {
      const row = rowOf(surface);
      expect(row, `missing row ${surface}`).toBeTruthy();
      // the ts cell (first cell after the surface name) carries +
      const cells = row!.split("|").map((c) => c.trim()).filter((c) => c !== "");
      expect(cells[1], `${surface} ts cell should be +`).toBe("+");
    }
  });

  test("cs/rs blank except where container-measured and registered; py blank except where natively measured", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    for (const row of rows) {
      // positional parse: drop only the structural empties before the first
      // and after the last pipe — inner blank cells are significant positions
      const raw = row.split("|");
      const cells = raw.slice(1, raw.length - 1).map((c) => c.trim());
      const surface = cells[0];
      const [tsCell, pyCell, csCell, rsCell, goCell] = cells.slice(1);
      // rs: measured green ONLY where a composite testee exists and the
      // containerized execution passed (RS-W02 ext-json, RS-W03 fabric-crypto);
      // blank elsewhere — same honesty doctrine as cs, never assumed.
      if (RS_MEASURED_SURFACES.has(surface)) {
        expect(rsCell, `${surface} rs cell must carry the measured +`).toBe("+");
      } else {
        expect(rsCell, `rs cell not blank on unmeasured surface ${surface}`).not.toMatch(/^[+-]$/);
      }
      // go: measured green ONLY where a composite testee exists and the
      // containerized execution passed (GO-W02 ext-json, GO-W04 fabric-crypto); blank elsewhere —
      // same honesty doctrine as cs/rs, never assumed.
      if (GO_MEASURED_SURFACES.has(surface)) {
        expect(goCell, `${surface} go cell must carry the measured +`).toBe("+");
      } else {
        expect(goCell, `go cell not blank on unmeasured surface ${surface}`).not.toMatch(/^[+-]$/);
      }
      // cs: measured green ONLY where a composite testee exists (CS-W01
      // ext-json); blank elsewhere — same honesty doctrine as py
      if (CS_MEASURED_SURFACES.has(surface)) {
        expect(csCell, `${surface} cs cell must carry the measured +`).toBe("+");
      } else {
        expect(csCell, `cs cell not blank on unmeasured surface ${surface}`).not.toMatch(/^[+-]$/);
      }
      // py: measured green ONLY where a native testee exists (WP1.a ext-json,
      // WP1.b fabric-crypto); blank elsewhere — honesty doctrine unchanged
      if (PY_DESIGNED_RED_SURFACES.has(surface)) {
        // measured and failing — the tribunal's condemnation is public
        expect(pyCell, `${surface} py cell must carry the designed-red -`).toBe("-");
      } else if (PY_MEASURED_SURFACES.has(surface)) {
        expect(pyCell, `${surface} py cell must carry the measured +`).toBe("+");
      } else {
        expect(pyCell, `py cell not blank on unmeasured surface ${surface}`).not.toMatch(/^[+-]$/);
      }
    }
  });
});

describe("per-case detail — matrix.json joins the canonical registry with real harness results", () => {
  test("every canonical test from the registry appears exactly once", () => {
    const registry = JSON.parse(readFileSync("registry/test-cases.json", "utf8"));
    const m = loadMatrix();
    const allCases = m.surfaces.flatMap((s) => s.cases.map((c) => c.name));
    expect(allCases.length).toBe(registry.cases.length);
    for (const rc of registry.cases) {
      expect(allCases, `missing canonical case ${rc.name}`).toContain(rc.name);
    }
  });

  test("ts passes exactly the canonical-registry case census — the harness-executed acceptance evidence", () => {
    const registry = JSON.parse(readFileSync("registry/test-cases.json", "utf8"));
    const m = loadMatrix();
    const allCases = m.surfaces.flatMap((s) => s.cases);
    const tsPass = allCases.filter((c) => c.ts === true).length;
    const tsFail = allCases.filter((c) => c.ts === false).length;
    const tsUnknown = allCases.filter((c) => c.ts === null).length;
    expect(tsPass, 'ts pass count must equal the canonical census — derived from registry/test-cases.json, never hardcoded').toBe(registry.cases.length);
    expect(tsFail).toBe(0);
    expect(tsUnknown).toBe(0); // WP5: every contract case is now measured — none unknown
  });

  test("every surface carries measured_at evidence from its harness report — freshness is visible", () => {
    const m = loadMatrix();
    for (const s of m.surfaces) {
      expect(typeof s.measured_at, `${s.surface} missing measured_at`).toBe("string");
      expect(s.measured_at!.length).toBeGreaterThan(0);
    }
  });

  test("py/cs/rs per-case: true on exactly the measured surfaces' canonical cases, null everywhere else", () => {
    const m = loadMatrix();
    const pyTrueBySurface: Record<string, number> = {};
    const csTrueBySurface: Record<string, number> = {};
    const rsTrueBySurface: Record<string, number> = {};
    const goTrueBySurface: Record<string, number> = {};
    let pyNonNullOutsideMeasured = 0;
    let csNonNullOutsideMeasured = 0;
    for (const s of m.surfaces) {
      for (const c of s.cases) {
        if (RS_MEASURED_SURFACES.has(s.surface)) {
          expect(c.rs, `rs ${s.surface} case ${c.name} must be measured true`).toBe(true);
          if (c.rs === true) rsTrueBySurface[s.surface] = (rsTrueBySurface[s.surface] ?? 0) + 1;
        } else {
          expect(c.rs, `rs must be null on ${c.name}`).toBeNull();
        }

        if (GO_MEASURED_SURFACES.has(s.surface)) {
          if ((GO_LIVE_DEFERRED_CASES[s.surface] ?? []).includes(c.name)) {
            expect(c.go, `go ${c.name} is live-deferred by contract — must stay honestly null until the live wave lands`).toBeNull();
          } else {
            expect(c.go, `go ${s.surface} case ${c.name} must be measured true`).toBe(true);
            if (c.go === true) goTrueBySurface[s.surface] = (goTrueBySurface[s.surface] ?? 0) + 1;
          }
        } else {
          expect(c.go, `go must be null on ${c.name}`).toBeNull();
        }

        if (CS_MEASURED_SURFACES.has(s.surface)) {
          expect(c.cs, `cs ${s.surface} case ${c.name} must be measured true`).toBe(true);
          if (c.cs === true) csTrueBySurface[s.surface] = (csTrueBySurface[s.surface] ?? 0) + 1;
        } else if (c.cs !== null) {
          csNonNullOutsideMeasured++;
        }
        if (PY_GREEN_SURFACES.has(s.surface)) {
          expect(c.py, `py ${s.surface} case ${c.name} must be measured true — green expectation`).toBe(true);
          if (c.py === true) pyTrueBySurface[s.surface] = (pyTrueBySurface[s.surface] ?? 0) + 1;
        } else if (PY_DESIGNED_RED_SURFACES.has(s.surface)) {
          // measured, never blank — the tribunal records every case verdict;
          // individual cases may pass or fail during the implementation wave
          expect(c.py, `py ${s.surface} case ${c.name} must be MEASURED (non-null) — designed-red is never blank`).not.toBeNull();
          if (c.py === true) pyTrueBySurface[s.surface] = (pyTrueBySurface[s.surface] ?? 0) + 1;
        } else if (c.py !== null) {
          pyNonNullOutsideMeasured++;
        }
      }
    }
    for (const [surface, count] of Object.entries(PY_MEASURED_CASE_COUNTS)) {
      if (PY_DESIGNED_RED_SURFACES.has(surface)) continue; // wave transition states are honest progress, exact counts pinned only at green
      expect(pyTrueBySurface[surface] ?? 0, `py true count on ${surface}`).toBe(count);
    }
    for (const [surface, count] of Object.entries(CS_MEASURED_CASE_COUNTS)) {
      expect(csTrueBySurface[surface] ?? 0, `cs true count on ${surface}`).toBe(count);
    }
    for (const [surface, count] of Object.entries(RS_MEASURED_CASE_COUNTS)) {
      expect(rsTrueBySurface[surface] ?? 0, `rs true count on ${surface}`).toBe(count);
    }
    for (const [surface, count] of Object.entries(GO_MEASURED_CASE_COUNTS)) {
      expect(goTrueBySurface[surface] ?? 0, `go true count on ${surface}`).toBe(count);
    }
    expect(pyNonNullOutsideMeasured, "py measured outside a native-testee surface — impossible").toBe(0);
    expect(csNonNullOutsideMeasured, "cs measured outside a composite-testee surface — impossible").toBe(0);
  });

  test("measured surfaces carry the python measurement evidence — totals and timestamps", () => {
    const m = loadMatrix();
    for (const [surface, count] of Object.entries(PY_MEASURED_CASE_COUNTS)) {
      const s = m.surfaces.find((x) => x.surface === surface)!;
      const raw = s as unknown as { totals_py?: { pass: number; fail: number } | null; measured_at_py?: string | null };
      if (PY_DESIGNED_RED_SURFACES.has(surface)) {
        // the tribunal MUST still be condemning — when the implementation wave
        // lands, fail hits 0, this assertion fails, and the expectation flip in
        // registry/expectations.json becomes the governance record of the landing
        expect(raw.totals_py, `${surface} designed-red must carry totals_py`).not.toBeNull();
        expect(raw.totals_py!.fail, `${surface} designed-red must still condemn (fail >= 1) — if the wave landed, flip the expectation`).toBeGreaterThanOrEqual(1);
        expect(raw.totals_py!.pass + raw.totals_py!.fail, `${surface} measured cases must equal the canonical census`).toBe(count);
      } else {
        expect(raw.totals_py, `${surface} must carry totals_py from the real python execution`).toEqual({ pass: count, fail: 0 });
      }
      expect(typeof raw.measured_at_py, `${surface} must carry measured_at_py freshness evidence`).toBe("string");
    }
    for (const s of m.surfaces) {
      if (!PY_MEASURED_SURFACES.has(s.surface)) {
        const r = s as unknown as { totals_py?: unknown };
        expect(r.totals_py ?? null, `${s.surface} must honestly carry no python measurement`).toBeNull();
      }
    }
  });

  test("cs-measured surfaces carry the container measurement evidence — totals and timestamps", () => {
    const m = loadMatrix();
    for (const [surface, count] of Object.entries(CS_MEASURED_CASE_COUNTS)) {
      const s = m.surfaces.find((x) => x.surface === surface)!;
      const raw = s as unknown as { totals_cs?: { pass: number; fail: number } | null; measured_at_cs?: string | null };
      expect(raw.totals_cs, `${surface} must carry totals_cs from the real container execution`).toEqual({ pass: count, fail: 0 });
      expect(typeof raw.measured_at_cs, `${surface} must carry measured_at_cs freshness evidence`).toBe("string");
    }
    for (const s of m.surfaces) {
      if (!CS_MEASURED_SURFACES.has(s.surface)) {
        const r = s as unknown as { totals_cs?: unknown };
        expect(r.totals_cs ?? null, `${s.surface} must honestly carry no cs measurement`).toBeNull();
      }
    }
  });

  test("rs-measured surfaces carry the container measurement evidence — totals and timestamps", () => {
    const m = loadMatrix();
    for (const [surface, count] of Object.entries(RS_MEASURED_CASE_COUNTS)) {
      const s = m.surfaces.find((x) => x.surface === surface)!;
      const raw = s as unknown as { totals_rs?: { pass: number; fail: number } | null; measured_at_rs?: string | null };
      expect(raw.totals_rs, `${surface} must carry totals_rs from the real container execution`).toEqual({ pass: count, fail: 0 });
      expect(typeof raw.measured_at_rs, `${surface} must carry measured_at_rs freshness evidence`).toBe("string");
    }
    for (const s of m.surfaces) {
      if (!RS_MEASURED_SURFACES.has(s.surface)) {
        const r = s as unknown as { totals_rs?: unknown };
        expect(r.totals_rs ?? null, `${s.surface} must honestly carry no rs measurement`).toBeNull();
      }
    }
  });

  test("go-measured surfaces carry the container measurement evidence — totals and timestamps", () => {
    const m = loadMatrix();
    for (const [surface, count] of Object.entries(GO_MEASURED_CASE_COUNTS)) {
      const s = m.surfaces.find((x) => x.surface === surface)!;
      const raw = s as unknown as { totals_go?: { pass: number; fail: number } | null; measured_at_go?: string | null };
      expect(raw.totals_go, `${surface} must carry totals_go from the real container execution`).toEqual({ pass: count, fail: 0 });
      expect(typeof raw.measured_at_go, `${surface} must carry measured_at_go freshness evidence`).toBe("string");
    }
    for (const s of m.surfaces) {
      if (!GO_MEASURED_SURFACES.has(s.surface)) {
        const r = s as unknown as { totals_go?: unknown };
        expect(r.totals_go ?? null, `${s.surface} must honestly carry no go measurement`).toBeNull();
      }
    }
  });
});

describe("oracle — re-emission from the same reports is byte-identical", () => {
  test("build-compliance --emit-only regenerates the exact same bytes", () => {
    const beforeMd = readFileSync(MATRIX_MD, "utf8");
    const beforeJson = readFileSync(MATRIX_JSON, "utf8");
    const r = spawnSync("bun", ["tools/build-compliance.ts", "--emit-only"], { encoding: "utf8", timeout: 60_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 300)).toBe(0);
    expect(readFileSync(MATRIX_MD, "utf8")).toBe(beforeMd);
    expect(readFileSync(MATRIX_JSON, "utf8")).toBe(beforeJson);
  });
});
