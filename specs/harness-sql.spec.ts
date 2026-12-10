/**
 * harness-sql.spec.ts — SQL generation conformance END-USER contract (M2.3).
 * End user: the implementer of a SQL-generation port (any language) who runs
 * the harness against the sql-generation golden and reads the verdict report
 * to learn whether their port emits the exact SQL text and tagged params the
 * contract demands — statement order, conflict-reporting CTEs, version
 * guards, soft-delete, temp-table bulk transactions included.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/sql-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/sql-testee-corrupted.ts";
const OUT_TS = "harness/out/report-sql-ts.json";
const OUT_CORRUPT = "harness/out/report-sql-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/sql/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 60_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every case carries the complete operation input", () => {
  const golden = JSON.parse(readFileSync("golden/sql/vectors.json", "utf8"));
  test("every case carries a structured input object", () => {
    for (const c of golden.cases) {
      expect(typeof c.input, `${c.id} missing input — testee cannot be driven`).toBe("object");
    }
  });
  test("input keys are complete per operation — actor-bearing ops carry actor, row ops carry rows", () => {
    for (const c of golden.cases) {
      const input = c.input ?? {};
      if (["add", "addMany", "updateMany", "deleteMany", "update", "delete"].includes(c.op)) {
        expect(input.actor, `${c.id} missing actor input`).toBeDefined();
      }
      if (c.op === "add") expect(input.values, `${c.id} missing values`).toBeDefined();
      if (c.op === "update") expect(input.payload, `${c.id} missing payload`).toBeDefined();
      if (c.op === "delete") expect(input.match, `${c.id} missing match`).toBeDefined();
      if (c.op === "findByUUID") expect(input.uuid, `${c.id} missing uuid`).toBeDefined();
      if (["addMany", "updateMany", "deleteMany"].includes(c.op)) {
        expect(input.rows, `${c.id} missing rows`).toBeDefined();
      }
    }
  });
  test("bigint inputs survive as tagged descriptors — version is never a bare JSON number", () => {
    const upd = golden.cases.find((c: { id: string }) => c.id === "update/version-guard");
    expect(upd).toBeDefined();
    const version = upd.input.payload.v.version;
    expect(version.k).toBe("bigint");
    expect(typeof version.v).toBe("string");
  });
});

describe("reference TS testee — calibration on the sql-generation surface", () => {
  test("runner exits 0 and all 8 cases pass byte-exact", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("sql-generation");
    expect(report.totals.pass).toBe(8);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the hard cases are exercised and pass — version guard, soft delete, temp-table bulk", () => {
    const report = readReport(OUT_TS);
    const ids = report.cases.map((c) => c.id);
    for (const id of [
      "add/plain", "update/version-guard", "delete/soft-delete",
      "add-many/temp-table-bulk", "update-many/temp-table-bulk", "delete-many/temp-table-bulk",
    ]) {
      expect(ids).toContain(id);
      expect(report.cases.find((c) => c.id === id)!.verdict).toBe("pass");
    }
  });
});

describe("negative-proof — a naive hand-written SQL port is condemned with evidence", () => {
  test("corrupted testee (no conflict-CTE, no version guard, hard delete) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    // the corruption is honest evidence: sql byte mismatch naming the case, not a crash
    const fails = report.cases.filter((c) => c.verdict === "fail");
    expect(fails.length).toBeGreaterThan(0);
    expect(fails[0].detail ?? "").toMatch(/sql|mismatch|step/i);
    // the semantically hardest drift must be caught: soft-delete vs hard delete
    const del = report.cases.find((c) => c.id === "delete/soft-delete");
    expect(del!.verdict, "hard-delete drift not condemned").toBe("fail");
  });
});

describe("surface documentation anti-drift — protocol and format registry carry sql-generation", () => {
  test("testee-protocol documents the sql-generate op and the recording-client contract", () => {
    const proto = readFileSync("harness/testee-protocol.md", "utf8");
    expect(proto).toMatch(/sql-generate/);
    expect(proto).toMatch(/sql-transcript/);
  });
  test("golden-format §6.5 documents the case input field", () => {
    const fmt = readFileSync("spec/golden-format.md", "utf8");
    const section = fmt.slice(fmt.indexOf("6.5"));
    expect(section).toMatch(/`input`/);
  });
});
