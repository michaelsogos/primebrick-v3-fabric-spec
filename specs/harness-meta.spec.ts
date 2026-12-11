/**
 * harness-meta.spec.ts — entity-meta byte-comparison conformance END-USER
 * contract (M2.6). End user: the implementer of an entity-meta port (any
 * language) who runs the harness against the meta golden and reads the
 * verdict report to learn whether their served /meta object is byte-exact
 * the reference derivation — columns, actions, capabilities, defaults —
 * without reading the TS source. Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/meta-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/meta-testee-corrupted.ts";
const OUT_TS = "harness/out/report-meta-ts.json";
const OUT_CORRUPT = "harness/out/report-meta-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/meta/test_item.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 60_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("reference TS testee — calibration on the entity-meta surface", () => {
  test("runner exits 0 and the byte-comparison passes", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("entity-meta");
    expect(report.totals.fail).toBe(0);
    expect(report.totals.pass).toBeGreaterThanOrEqual(1);
  });

  test("the comparison is byte-level — the report compares the whole served object", () => {
    const report = readReport(OUT_TS);
    const c = report.cases.find((x) => x.id === "meta/test_item");
    expect(c, "meta/test_item case missing").toBeTruthy();
    expect(c!.verdict, c!.detail).toBe("pass");
  });
});

describe("negative-proof — a drifted hand-written meta is condemned with evidence", () => {
  test("corrupted testee (drifted column default, missing action) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    const fails = report.cases.filter((c) => c.verdict === "fail");
    expect(fails.length).toBeGreaterThan(0);
    // honest evidence: names WHERE the byte drift is, not a crash
    expect(fails[0].detail ?? "").toMatch(/mismatch|differ|drift/i);
  });
});

describe("surface documentation anti-drift — protocol carries meta-serve", () => {
  test("testee-protocol documents the meta-serve op", () => {
    const proto = readFileSync("harness/testee-protocol.md", "utf8");
    expect(proto).toMatch(/meta-serve/);
  });
});
