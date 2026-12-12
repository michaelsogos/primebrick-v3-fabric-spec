/**
 * python-meta.spec.ts — python entity-meta conformance END-USER contract (WP4).
 * End user: the auditor who runs the harness against golden/meta/test_item.json
 * with the PYTHON testee — the fifth py cell of the compliance matrix.
 * The meta object is deep-compared ORDER-SENSITIVELY — key order is contract.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface Report {
  surface: string; totals: { pass: number; fail: number };
  cases: { id: string; verdict: string; detail?: string }[];
}

const PY_TESTEE = "harness/testees/py/meta-testee.py";
const OUT_PY = "harness/out/report-meta-py.json";

describe("python entity-meta conformance — measured never assumed", () => {
  test("the python meta testee file exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("runner completes against the python testee and writes a report", () => {
    const r = spawnSync("bun", ["harness/run.ts", "golden/meta/test_item.json", PY_TESTEE, OUT_PY], { encoding: "utf8", timeout: 120_000 });
    expect(existsSync(OUT_PY), `no report — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = JSON.parse(readFileSync(OUT_PY, "utf8")) as Report;
    expect(report.surface).toBe("entity-meta");
  });

  test("GREEN bar: 1/1 pass — byte-exact order-sensitive meta assembly", () => {
    const report = JSON.parse(readFileSync(OUT_PY, "utf8")) as Report;
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 200)}`).join("\n")).toBe("");
    expect(report.totals.pass).toBe(1);
    expect(report.totals.fail).toBe(0);
  });
});
