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

// surfaces with a native python testee measured into the matrix (WP1.a+
// slices extend this set — every entry is backed by a real harness
// execution report, never by assumption)
const PY_MEASURED_SURFACES = new Set(["ext-json", "fabric-crypto", "sql-generation", "http-crud", "entity-meta", "type-mapping", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format"]);
// CS-W01: cs is measured exactly where a composite-testee adapter exists AND
// a real containerized execution has passed — registration-after-the-fact
// mirroring build-compliance.ts CS_TESTEES. Everything else stays blank:
// unknown, never assumed.
const CS_MEASURED_SURFACES = new Set(["ext-json"]);
const CS_MEASURED_CASE_COUNTS: Record<string, number> = { "ext-json": 45 };

const PY_MEASURED_CASE_COUNTS: Record<string, number> = { "ext-json": 45, "fabric-crypto": 16, "sql-generation": 8, "http-crud": 11, "entity-meta": 1, "type-mapping": 37, "migration-outcomes": 11, "write-path": 10, "read-path": 17, "events": 6, "schema-domain": 13, "service-lifecycle": 7, "config-resolution": 9, "auth-gateway-identity": 9, "http-server-boot": 11, "rpc-route-dispatch": 13, "route-auth-rbac": 9, "route-apikey-auth": 10, "route-mfa-stepup": 8, "route-sse-stream": 7, "route-traffic-enforcement": 17, "entity-crud-core": 14, "entity-extended-ops": 21, "entity-export-engine": 5, "service-routes-composition": 6, "microservice-boot-env": 9, "message-key-provider": 6, "secret-vault-reader": 6, "boot-orchestration": 5, "logger-format": 15 };

interface MatrixJson {
  matrix_version: number;
  generated_by: string;
  semantics: string;
  surfaces: {
    surface: string;
    measured_at: string | null;
    cases: { name: string; ts: boolean | null; py: boolean | null; cs: boolean | null; rs: boolean | null }[];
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
  test("matrix.md table carries exactly the 30 surfaces as rows and ts/py/cs/rs as columns", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    for (const surface of ["ext-json", "fabric-crypto", "type-mapping", "sql-generation", "http-crud", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format"]) {
      expect(md.includes(surface), `matrix.md missing row ${surface}`).toBe(true);
    }
    const headerLine = md.split("\n").find((l) => l.includes("ts") && l.includes("py") && l.includes("cs") && l.includes("rs") && l.includes("|"));
    expect(headerLine, "matrix.md missing language column header").toBeTruthy();
  });

  test("ts column is + exactly on the thirty harness-executed surfaces (W20a: logger-format joined)", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    const rowOf = (surface: string) => rows.find((l) => l.includes(surface));
    for (const surface of ["ext-json", "fabric-crypto", "type-mapping", "sql-generation", "http-crud", "migration-outcomes", "write-path", "read-path", "events", "schema-domain", "service-lifecycle", "entity-meta", "config-resolution", "auth-gateway-identity", "http-server-boot", "rpc-route-dispatch", "route-auth-rbac", "route-apikey-auth", "route-mfa-stepup", "route-sse-stream", "route-traffic-enforcement", "entity-crud-core", "entity-extended-ops", "entity-export-engine", "service-routes-composition", "microservice-boot-env", "message-key-provider", "secret-vault-reader", "boot-orchestration", "logger-format"]) {
      const row = rowOf(surface);
      expect(row, `missing row ${surface}`).toBeTruthy();
      // the ts cell (first cell after the surface name) carries +
      const cells = row!.split("|").map((c) => c.trim()).filter((c) => c !== "");
      expect(cells[1], `${surface} ts cell should be +`).toBe("+");
    }
  });

  test("cs is blank except where container-measured (CS-W01: ext-json); rs blank everywhere; py blank except where natively measured", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    for (const row of rows) {
      // positional parse: drop only the structural empties before the first
      // and after the last pipe — inner blank cells are significant positions
      const raw = row.split("|");
      const cells = raw.slice(1, raw.length - 1).map((c) => c.trim());
      const surface = cells[0];
      const [tsCell, pyCell, csCell, rsCell] = cells.slice(1);
      // rs: never any measurement yet — blank honestly
      expect(rsCell, `rs cell not blank in row: ${row.slice(0, 60)}`).not.toMatch(/^[+-]$/);
      // cs: measured green ONLY where a composite testee exists (CS-W01
      // ext-json); blank elsewhere — same honesty doctrine as py
      if (CS_MEASURED_SURFACES.has(surface)) {
        expect(csCell, `${surface} cs cell must carry the measured +`).toBe("+");
      } else {
        expect(csCell, `cs cell not blank on unmeasured surface ${surface}`).not.toMatch(/^[+-]$/);
      }
      // py: measured green ONLY where a native testee exists (WP1.a ext-json,
      // WP1.b fabric-crypto); blank elsewhere — honesty doctrine unchanged
      if (PY_MEASURED_SURFACES.has(surface)) {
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

  test("ts passes exactly the 362 harness-executed cases — the thirty-surface acceptance evidence", () => {
    const m = loadMatrix();
    const allCases = m.surfaces.flatMap((s) => s.cases);
    const tsPass = allCases.filter((c) => c.ts === true).length;
    const tsFail = allCases.filter((c) => c.ts === false).length;
    const tsUnknown = allCases.filter((c) => c.ts === null).length;
    expect(tsPass).toBe(362);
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

  test("py/cs per-case: true on exactly the measured surfaces' canonical cases, null everywhere else; rs null everywhere", () => {
    const m = loadMatrix();
    const pyTrueBySurface: Record<string, number> = {};
    const csTrueBySurface: Record<string, number> = {};
    let pyNonNullOutsideMeasured = 0;
    let csNonNullOutsideMeasured = 0;
    for (const s of m.surfaces) {
      for (const c of s.cases) {
        expect(c.rs, `rs must be null on ${c.name}`).toBeNull();
        if (CS_MEASURED_SURFACES.has(s.surface)) {
          expect(c.cs, `cs ${s.surface} case ${c.name} must be measured true`).toBe(true);
          if (c.cs === true) csTrueBySurface[s.surface] = (csTrueBySurface[s.surface] ?? 0) + 1;
        } else if (c.cs !== null) {
          csNonNullOutsideMeasured++;
        }
        if (PY_MEASURED_SURFACES.has(s.surface)) {
          expect(c.py, `py ${s.surface} case ${c.name} must be measured true`).toBe(true);
          if (c.py === true) pyTrueBySurface[s.surface] = (pyTrueBySurface[s.surface] ?? 0) + 1;
        } else if (c.py !== null) {
          pyNonNullOutsideMeasured++;
        }
      }
    }
    for (const [surface, count] of Object.entries(PY_MEASURED_CASE_COUNTS)) {
      expect(pyTrueBySurface[surface] ?? 0, `py true count on ${surface}`).toBe(count);
    }
    for (const [surface, count] of Object.entries(CS_MEASURED_CASE_COUNTS)) {
      expect(csTrueBySurface[surface] ?? 0, `cs true count on ${surface}`).toBe(count);
    }
    expect(pyNonNullOutsideMeasured, "py measured outside a native-testee surface — impossible").toBe(0);
    expect(csNonNullOutsideMeasured, "cs measured outside a composite-testee surface — impossible").toBe(0);
  });

  test("measured surfaces carry the python measurement evidence — totals and timestamps", () => {
    const m = loadMatrix();
    for (const [surface, count] of Object.entries(PY_MEASURED_CASE_COUNTS)) {
      const s = m.surfaces.find((x) => x.surface === surface)!;
      const raw = s as unknown as { totals_py?: { pass: number; fail: number } | null; measured_at_py?: string | null };
      expect(raw.totals_py, `${surface} must carry totals_py from the real python execution`).toEqual({ pass: count, fail: 0 });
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
