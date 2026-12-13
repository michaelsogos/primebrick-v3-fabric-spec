/**
 * python-type-mapping.spec.ts — type-mapping conformance END-USER contract (WP5).
 * End user: the auditor who runs the harness against golden/type-mapping/vectors.json.
 * This slice COMPLETES the contract: before it, the surface had vectors but no
 * harness driver and no testee — blank even for typescript. After it, both the
 * reference implementation AND the python port are measured on all 37 cases
 * (21 driver + 5 hydrate + 5 param + 4 wire + 2 neg). Persistent spec.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface Report {
  surface: string; totals: { pass: number; fail: number };
  cases: { id: string; verdict: string; detail?: string }[];
}

const TS_TESTEE = "harness/testees/ts/type-mapping-testee.ts";
const PY_TESTEE = "harness/testees/py/type-mapping-testee.py";
const GOLDEN = "golden/type-mapping/vectors.json";
const TOTAL_CASES = 37;

function run(testee: string, out: string) {
  return spawnSync("bun", ["harness/run.ts", GOLDEN, testee, out], { encoding: "utf8", timeout: 120_000 });
}
function readReport(out: string): Report {
  return JSON.parse(readFileSync(out, "utf8")) as Report;
}

describe("type-mapping contract completion — harness + typescript reference measured", () => {
  test("the typescript reference testee exists", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("reference GREEN: 37/37 — the oracle itself is measured, never assumed", () => {
    const r = run(TS_TESTEE, "harness/out/report-type-mapping-ts.json");
    expect(existsSync("harness/out/report-type-mapping-ts.json"), `no ts report — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport("harness/out/report-type-mapping-ts.json");
    expect(report.surface).toBe("type-mapping");
    expect(report.cases.length).toBe(TOTAL_CASES);
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 160)}`).join("\n")).toBe("");
    expect(report.totals.pass).toBe(TOTAL_CASES);
  });
});

describe("python type-mapping conformance — measured never assumed", () => {
  test("the python type-mapping testee exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("python GREEN: 37/37 — including precision-loss honesty and neg rejections", () => {
    const r = run(PY_TESTEE, "harness/out/report-type-mapping-py.json");
    expect(existsSync("harness/out/report-type-mapping-py.json"), `no py report — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport("harness/out/report-type-mapping-py.json");
    expect(report.cases.length).toBe(TOTAL_CASES);
    for (const c of report.cases) {
      expect(c.detail ?? "", `${c.id} mechanism failure`).not.toContain("no response from testee");
    }
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 160)}`).join("\n")).toBe("");
    expect(report.totals.pass).toBe(TOTAL_CASES);
  });
});
