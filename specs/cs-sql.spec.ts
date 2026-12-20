/**
 * cs-sql.spec.ts — C# sql-generation conformance END-USER contract (CS-W03 MG2).
 * End user: the C# implementer (or auditor) who runs the harness against the
 * sql-generation golden vectors with the C# composite testee and reads the
 * verdict report — the sql-generation cell of the cs column in the compliance
 * matrix. Measured by the same 8 canonical cases as the typescript reference
 * and the python port: byte-exact transcripts (whitespace included),
 * positional params with write-position allocation, audit injection, guard
 * chains, and the transactional temp-table bulk scripts.
 *
 * SPEC-FIRST (2026-12-19): this contract was written BEFORE the C# MG2
 * implementation chain exists — entity metadata, query builder, write
 * generation, recording client are all unconverted. Every conformance test
 * here is RED by construction and flips GREEN only when real converted
 * behavior lands: the failure details ARE the work instructions, never a
 * mechanism noise. Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; testee: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const CS_TESTEE = "harness/testees/cs/sql-generation.cs";
const OUT_CS = "harness/out/report-sql-cs.json";

function runCsHarness() {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/sql/vectors.json", CS_TESTEE, OUT_CS],
    { encoding: "utf8", timeout: 600_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("cs sql testee readiness — adapter exists and is wired into the composite dispatch", () => {
  test("the cs sql testee file exists in harness/testees/cs/", () => {
    expect(existsSync(CS_TESTEE)).toBe(true);
  });

  test("the composite host dispatches the sql-generation adapter id", () => {
    const program = readFileSync("harness/testees/cs/Program.cs", "utf8");
    expect(program).toContain('"sql-generation"');
  });
});

describe("cs sql-generation conformance — the 8 canonical cases, measured never assumed", () => {
  test("runner completes against the cs testee and writes a report", () => {
    const r = runCsHarness();
    expect(existsSync(OUT_CS), `no report written — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport(OUT_CS);
    expect(report.surface).toBe("sql-generation");
    expect(report.testee).toBe(CS_TESTEE);
    // the cs harness run carries the incremental container build inside the
    // same spawn (runner doctrine) — minutes on a cold artifacts cache, tens
    // of seconds warm; the bun default 5s test timeout can never contain it.
  }, 600_000);

  test("every canonical case received a verdict — zero mechanism failures", () => {
    const report = readReport(OUT_CS);
    expect(report.cases.length).toBe(8);
    for (const c of report.cases) {
      expect(["pass", "fail"], `${c.id} has no verdict`).toContain(c.verdict);
      expect(c.detail ?? "", `${c.id} mechanism failure`).not.toContain("no response from testee");
    }
  });

  test("GREEN bar: 8/8 pass — the sql-generation cs cell is green truthfully", () => {
    const report = readReport(OUT_CS);
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(
      failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 200)}`).join("\n"),
      `${failures.length} failing case(s)`,
    ).toBe("");
    expect(report.totals.pass).toBe(8);
    expect(report.totals.fail).toBe(0);
  });

  test("the contractual hard cases pass — byte-exact enterprise SQL, guards, bulk scripts", () => {
    const report = readReport(OUT_CS);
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
