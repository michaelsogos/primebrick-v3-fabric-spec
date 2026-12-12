/**
 * python-ext-json.spec.ts — python ext-json conformance END-USER contract (WP1.a).
 * End user: the python implementer (or auditor) who runs the harness against
 * the ext-json golden vectors with the PYTHON testee and reads the verdict
 * report — the first non-empty cell of the py column in the compliance matrix.
 * The contract property: the python implementation is measured by the same
 * 45 canonical cases as the typescript reference, with zero adaptation of
 * judgment — the runner alone decides.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; testee: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const PY_TESTEE = "harness/testees/py/ext-json-testee.py";
const OUT_PY = "harness/out/report-ext-json-py.json";

function runPyHarness() {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/ext-json/vectors.json", PY_TESTEE, OUT_PY],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("python testee readiness — the adapter exists and speaks the protocol", () => {
  test("the python testee file exists in harness/testees/py/", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("a python interpreter is available on this machine", () => {
    const r = spawnSync("python", ["--version"], { encoding: "utf8", timeout: 15_000 });
    expect(r.status).toBe(0);
    expect((r.stdout || r.stderr || "")).toMatch(/Python 3\.(1[1-9]|[2-9]\d)/);
  });

  test("the testee answers the stdio batch protocol (handshake probe)", () => {
    // one minimal ser request, end-to-end through the real runner mechanics:
    // the testee must respond on stdout with a well-formed response line.
    const probe = spawnSync(
      "python",
      [PY_TESTEE],
      {
        encoding: "utf8",
        timeout: 30_000,
        input: JSON.stringify({
          id: "probe/handshake", op: "ser",
          input: { k: "object", v: { v: { k: "number", v: 42 } } },
        }) + "\n",
      },
    );
    expect(probe.error, String(probe.error)).toBeUndefined();
    const line = (probe.stdout ?? "").trim().split("\n")[0] ?? "";
    expect(line.length, `no protocol response on stdout — stderr: ${(probe.stderr ?? "").slice(0, 300)}`).toBeGreaterThan(0);
    const resp = JSON.parse(line);
    expect(resp.id).toBe("probe/handshake");
    expect(typeof resp.ok).toBe("boolean");
  });
});

describe("python ext-json conformance — the 45 canonical cases, measured never assumed", () => {
  test("runner completes against the python testee and writes a report", () => {
    const r = runPyHarness();
    expect(existsSync(OUT_PY), `no report written — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport(OUT_PY);
    expect(report.surface).toBe("ext-json");
    expect(report.testee).toBe(PY_TESTEE);
  });

  test("every canonical case received a verdict — zero mechanism failures", () => {
    const report = readReport(OUT_PY);
    expect(report.cases.length).toBe(45);
    for (const c of report.cases) {
      expect(["pass", "fail"], `${c.id} has no verdict`).toContain(c.verdict);
      expect(c.detail ?? "", `${c.id} mechanism failure`).not.toContain("no response from testee");
    }
  });

  test("GREEN bar: 45/45 pass — the py column first cell is green truthfully", () => {
    const report = readReport(OUT_PY);
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(
      failures.map((c) => `${c.id}: ${c.detail}`).join("\n"),
      `${failures.length} failing case(s)`,
    ).toBe("");
    expect(report.totals.pass).toBe(45);
    expect(report.totals.fail).toBe(0);
  });

  test("the contractual hard cases pass — bigint exactness, key order, strict rejection", () => {
    const report = readReport(OUT_PY);
    const verdict = (id: string) => report.cases.find((c) => c.id === id)?.verdict;
    for (const id of [
      "ser/bigint-huge", "ser/bigint-negative-huge", "ser/key-order-preserved",
      "des/huge-int-exact", "des/over-safe-exact", "des/e-notation-int-becomes-bigint",
      "des/rfc7807-status-stays-number", "des/status-elsewhere-stays-bigint",
      "neg/duplicate-key", "neg/duplicate-key-nested", "neg/trailing-comma-object",
      "neg/leading-zero", "neg/bare-identifier", "neg/empty-input",
    ]) {
      expect(verdict(id), `${id} must pass`).toBe("pass");
    }
  });
});
