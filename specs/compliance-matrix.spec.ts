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
 * the harness actually executes — type-mapping has no harness op, so its
 * ts cell is honestly blank too: extraction fidelity is not conformance.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const MATRIX_MD = "compliance/matrix.md";
const MATRIX_JSON = "compliance/matrix.json";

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
  test("matrix.md table carries exactly the 7 surfaces as rows and ts/py/cs/rs as columns", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    for (const surface of ["ext-json", "fabric-crypto", "type-mapping", "sql-generation", "http-crud", "entity-meta", "migration-outcomes"]) {
      expect(md.includes(surface), `matrix.md missing row ${surface}`).toBe(true);
    }
    const headerLine = md.split("\n").find((l) => l.includes("ts") && l.includes("py") && l.includes("cs") && l.includes("rs") && l.includes("|"));
    expect(headerLine, "matrix.md missing language column header").toBeTruthy();
  });

  test("ts column is + exactly on the six harness-executed surfaces — type-mapping is honestly blank", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    const rowOf = (surface: string) => rows.find((l) => l.includes(surface));
    for (const surface of ["ext-json", "fabric-crypto", "sql-generation", "http-crud", "entity-meta", "migration-outcomes"]) {
      const row = rowOf(surface);
      expect(row, `missing row ${surface}`).toBeTruthy();
      // the ts cell (first cell after the surface name) carries +
      const cells = row!.split("|").map((c) => c.trim()).filter((c) => c !== "");
      expect(cells[1], `${surface} ts cell should be +`).toBe("+");
    }
    const tm = rowOf("type-mapping");
    expect(tm).toBeTruthy();
    const tmCells = tm!.split("|").map((c) => c.trim()).filter((c) => c !== "");
    expect(tmCells[1], "type-mapping ts cell must be honestly blank — no harness op exists").not.toBe("+");
  });

  test("cs/rs columns are blank everywhere; py is blank except where natively measured (WP1.a: ext-json)", () => {
    const md = readFileSync(MATRIX_MD, "utf8");
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---") && !/^\|\s*surface/i.test(l));
    for (const row of rows) {
      // positional parse: drop only the structural empties before the first
      // and after the last pipe — inner blank cells are significant positions
      const raw = row.split("|");
      const cells = raw.slice(1, raw.length - 1).map((c) => c.trim());
      const surface = cells[0];
      const [tsCell, pyCell, csCell, rsCell] = cells.slice(1);
      // cs/rs: never any measurement yet — blank honestly
      for (const cell of [csCell, rsCell]) {
        expect(cell, `cs/rs cell not blank in row: ${row.slice(0, 60)}`).not.toMatch(/^[+-]$/);
      }
      // py: measured green ONLY on ext-json (the WP1.a first cell); blank elsewhere
      if (surface === "ext-json") {
        expect(pyCell, "ext-json py cell must carry the measured + (WP1.a acceptance)").toBe("+");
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

  test("ts passes exactly the 92 harness-executed cases — the six-surface acceptance evidence", () => {
    const m = loadMatrix();
    const allCases = m.surfaces.flatMap((s) => s.cases);
    const tsPass = allCases.filter((c) => c.ts === true).length;
    const tsFail = allCases.filter((c) => c.ts === false).length;
    const tsUnknown = allCases.filter((c) => c.ts === null).length;
    expect(tsPass).toBe(92);
    expect(tsFail).toBe(0);
    expect(tsUnknown).toBe(37); // the type-mapping contract cases — no harness op
  });

  test("every surface carries measured_at evidence from its harness report — freshness is visible", () => {
    const m = loadMatrix();
    for (const s of m.surfaces) {
      if (s.surface === "type-mapping") {
        expect(s.measured_at, "type-mapping must honestly carry no measurement").toBeNull();
      } else {
        expect(typeof s.measured_at, `${s.surface} missing measured_at`).toBe("string");
        expect(s.measured_at!.length).toBeGreaterThan(0);
      }
    }
  });

  test("py per-case: true on exactly the 45 ext-json canonical cases, null everywhere else; cs/rs null everywhere", () => {
    const m = loadMatrix();
    let pyTrue = 0;
    let pyNonNullOutsideExtJson = 0;
    for (const s of m.surfaces) {
      for (const c of s.cases) {
        expect(c.cs, `cs must be null on ${c.name}`).toBeNull();
        expect(c.rs, `rs must be null on ${c.name}`).toBeNull();
        if (s.surface === "ext-json") {
          expect(c.py, `py ext-json case ${c.name} must be measured true`).toBe(true);
          if (c.py === true) pyTrue++;
        } else if (c.py !== null) {
          pyNonNullOutsideExtJson++;
        }
      }
    }
    expect(pyTrue).toBe(45);
    expect(pyNonNullOutsideExtJson, "py measured outside ext-json — impossible without a native testee").toBe(0);
  });

  test("ext-json surface carries the python measurement evidence — totals and timestamp", () => {
    const m = loadMatrix();
    const ext = m.surfaces.find((s) => s.surface === "ext-json")!;
    const raw = ext as unknown as { totals_py?: { pass: number; fail: number } | null; measured_at_py?: string | null };
    expect(raw.totals_py, "ext-json must carry totals_py from the real python execution").toEqual({ pass: 45, fail: 0 });
    expect(typeof raw.measured_at_py, "ext-json must carry measured_at_py freshness evidence").toBe("string");
    for (const s of m.surfaces) {
      if (s.surface !== "ext-json") {
        const r = s as unknown as { totals_py?: unknown };
        expect(r.totals_py ?? null, `${s.surface} must honestly carry no python measurement`).toBeNull();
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
