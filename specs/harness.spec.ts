/**
 * harness.spec.ts — the conformance harness END-USER contract (M1.4).
 * End user: whoever reads the verdict report to learn whether an
 * implementation conforms — never the mechanism.
 *
 * v0 scope: ext-json surface, TS reference testee (calibration) +
 * deliberately corrupted testee (negative-proof: a harness that cannot
 * fail proves nothing).
 */
import { test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  harness: string; surface: string; testee: string; started_at: string;
  totals: { pass: number; fail: number };
  cases: CaseVerdict[];
}

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/ext-json/vectors.json", testeeFile, outPath],
    { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 },
  );
}

function readReport(outPath: string): Report {
  return JSON.parse(readFileSync(outPath, "utf8")) as Report;
}

const TS_TESTEE = "harness/testees/ts/ext-json-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/ext-json-testee-corrupted.ts";
const OUT_TS = "harness/out/report-ts.json";
const OUT_CORRUPT = "harness/out/report-corrupted.json";

test("reference testee: runner exits 0 and all 45 ext-json cases pass", () => {
  const r = runHarness(TS_TESTEE, OUT_TS);
  expect(r.status).toBe(0);
  expect(existsSync(OUT_TS)).toBe(true);
  const report = readReport(OUT_TS);
  expect(report.totals.pass).toBe(45);
  expect(report.totals.fail).toBe(0);
  for (const c of report.cases) expect(c.verdict).toBe("pass");
});

test("comparison semantics: byte-exact ser, structural des, marker-match neg all exercised", () => {
  const report = readReport(OUT_TS);
  const ids = report.cases.map((c) => c.id);
  // the hard cases — precision, order, rfc7807 exception, error positions
  for (const id of [
    "ser/bigint-huge", "ser/key-order-preserved", "ser/float-simple",
    "des/huge-int-exact", "des/rfc7807-status-stays-number", "des/e-notation-int-becomes-bigint",
    "neg/duplicate-key", "neg/unexpected-end",
  ]) {
    expect(ids).toContain(id);
    expect(report.cases.find((c) => c.id === id)!.verdict).toBe("pass");
  }
});

test("negative-proof: corrupted testee fails with non-zero exit and correct failing case ids", () => {
  const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
  expect(r.status).not.toBe(0);
  const report = readReport(OUT_CORRUPT);
  expect(report.totals.fail).toBeGreaterThan(0);
  const failing = report.cases.filter((c) => c.verdict === "fail").map((c) => c.id);
  // a plain-JSON implementation MUST fail at least: huge bigint precision,
  // duplicate-key rejection, int-becomes-bigint semantics
  expect(failing).toContain("des/huge-int-exact");
  expect(failing).toContain("neg/duplicate-key");
  // every failing case carries a human-readable detail — a verdict without
  // evidence is useless to the report reader
  for (const c of report.cases) if (c.verdict === "fail") expect(typeof c.detail).toBe("string");
});

test("report shape is contractual: identity, totals, per-case verdicts, timestamp", () => {
  const report = readReport(OUT_TS);
  expect(report.harness).toBeTruthy();
  expect(report.surface).toBe("ext-json");
  expect(report.testee).toContain("ext-json-testee");
  expect(typeof report.started_at).toBe("string");
  expect(report.cases.length).toBe(45);
});

test("byte-determinism: two identical runs produce identical reports modulo started_at", () => {
  runHarness(TS_TESTEE, "harness/out/report-det-a.json");
  runHarness(TS_TESTEE, "harness/out/report-det-b.json");
  const a = readReport("harness/out/report-det-a.json");
  const b = readReport("harness/out/report-det-b.json");
  a.started_at = "<masked>";
  b.started_at = "<masked>";
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
});
