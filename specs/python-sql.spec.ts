/**
 * python-sql.spec.ts — python sql-generation conformance END-USER contract (WP2).
 * End user: the python implementer (or auditor) who runs the harness against
 * the sql-generation golden vectors with the PYTHON testee and reads the
 * verdict report — the third cell of the py column in the compliance matrix.
 * Measured by the same 8 canonical cases as the typescript reference:
 * byte-exact transcripts (whitespace included), positional params with
 * write-position allocation, audit injection, guard chains, and the
 * transactional temp-table bulk scripts.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; testee: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const PY_TESTEE = "harness/testees/py/sql-testee.py";
const OUT_PY = "harness/out/report-sql-py.json";

function runPyHarness() {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/sql/vectors.json", PY_TESTEE, OUT_PY],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("python sql testee readiness — adapter exists and speaks the protocol", () => {
  test("the python sql testee file exists in harness/testees/py/", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("the testee answers the stdio batch protocol (handshake probe on findByUUID)", () => {
    const probe = spawnSync(
      "python",
      [PY_TESTEE],
      {
        encoding: "utf8",
        timeout: 30_000,
        input: JSON.stringify({
          id: "probe/handshake", op: "sql-generate",
          input: { entity: "test_item", operation: "findByUUID", args: { uuid: { k: "string", v: "018e4f2a-1234-7000-8000-000000000042" } } },
        }) + "\n",
      },
    );
    expect(probe.error, String(probe.error)).toBeUndefined();
    const line = (probe.stdout ?? "").trim().split("\n")[0] ?? "";
    expect(line.length, `no protocol response on stdout — stderr: ${(probe.stderr ?? "").slice(0, 300)}`).toBeGreaterThan(0);
    const resp = JSON.parse(line);
    expect(resp.id).toBe("probe/handshake");
    expect(resp.ok, `handshake errored: ${resp.error ?? ""}`).toBe(true);
    expect(resp.output?.k).toBe("sql-transcript");
  });
});

describe("python sql-generation conformance — the 8 canonical cases, measured never assumed", () => {
  test("runner completes against the python testee and writes a report", () => {
    const r = runPyHarness();
    expect(existsSync(OUT_PY), `no report written — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport(OUT_PY);
    expect(report.surface).toBe("sql-generation");
    expect(report.testee).toBe(PY_TESTEE);
  });

  test("every canonical case received a verdict — zero mechanism failures", () => {
    const report = readReport(OUT_PY);
    expect(report.cases.length).toBe(8);
    for (const c of report.cases) {
      expect(["pass", "fail"], `${c.id} has no verdict`).toContain(c.verdict);
      expect(c.detail ?? "", `${c.id} mechanism failure`).not.toContain("no response from testee");
    }
  });

  test("GREEN bar: 8/8 pass — the third py cell is green truthfully", () => {
    const report = readReport(OUT_PY);
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(
      failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 200)}`).join("\n"),
      `${failures.length} failing case(s)`,
    ).toBe("");
    expect(report.totals.pass).toBe(8);
    expect(report.totals.fail).toBe(0);
  });

  test("the contractual hard cases pass — byte-exact enterprise SQL, guards, bulk scripts", () => {
    const report = readReport(OUT_PY);
    const verdict = (id: string) => report.cases.find((c) => c.id === id)?.verdict;
    for (const id of [
      "add/plain", "update/version-guard", "delete/soft-delete",
      "find-by-uuid/plain", "find-all/default-excluded-deleted",
      "add-many/temp-table-bulk", "update-many/temp-table-bulk", "delete-many/temp-table-bulk",
    ]) {
      expect(verdict(id), `${id} must pass`).toBe("pass");
    }
  });
});
