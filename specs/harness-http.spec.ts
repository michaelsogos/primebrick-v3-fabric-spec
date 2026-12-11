/**
 * harness-http.spec.ts — HTTP CRUD wire conformance END-USER contract (M2.6).
 * End user: the implementer of an HTTP entity-CRUD port (any language) who
 * runs the harness against the http-crud golden and reads the verdict report
 * to learn whether their chain — routing, auth deserialization, RBAC,
 * validation, service, RFC 7807 mapping — reproduces the exact wire
 * responses the contract demands. Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/http-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/http-testee-corrupted.ts";
const OUT_TS = "harness/out/report-http-ts.json";
const OUT_CORRUPT = "harness/out/report-http-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/http/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every case carries the complete replayable request", () => {
  const golden = JSON.parse(readFileSync("golden/http/vectors.json", "utf8"));
  test("every case carries method, path, user — and the store state the scenario assumes", () => {
    for (const c of golden.cases) {
      expect(typeof c.input.method, `${c.id} missing method`).toBe("string");
      expect(typeof c.input.path, `${c.id} missing path`).toBe("string");
      expect(typeof c.input.user, `${c.id} missing user`).toBe("string");
      expect(["fixture-rows", "empty"], `${c.id} missing/invalid store state — the persistence scenario is part of the contract input`).toContain(c.input.store);
    }
  });
});

describe("reference TS testee — calibration on the http-crud surface", () => {
  test("runner exits 0 and all 11 cases pass byte-exact", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("http-crud");
    expect(report.totals.pass).toBe(11);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the hard cases are exercised and pass — RFC7807 taxonomy, RBAC, not-found, envelope strictness", () => {
    const report = readReport(OUT_TS);
    const ids = report.cases.map((c) => c.id);
    for (const id of [
      "create/success", "create/validation-error-envelope", "create/forbidden-rbac",
      "get/not-found", "list/unauthenticated", "delete/not-found",
    ]) {
      expect(ids).toContain(id);
      expect(report.cases.find((c) => c.id === id)!.verdict).toBe("pass");
    }
  });
});

describe("negative-proof — a naive hand-written HTTP port is condemned with evidence", () => {
  test("corrupted testee (200-for-create, no internal_code, non-strict envelope) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    const fails = report.cases.filter((c) => c.verdict === "fail");
    expect(fails.length).toBeGreaterThan(0);
    expect(fails[0].detail ?? "").toMatch(/status|body|mismatch/i);
    // the semantically hardest drift must be caught: create must be 201, never 200
    const create = report.cases.find((c) => c.id === "create/success");
    expect(create!.verdict, "200-for-create drift not condemned").toBe("fail");
  });
});

describe("surface documentation anti-drift — protocol and format registry carry http-serve", () => {
  test("testee-protocol documents the http-serve op and the store/recording contract", () => {
    const proto = readFileSync("harness/testee-protocol.md", "utf8");
    expect(proto).toMatch(/http-serve/);
    expect(proto).toMatch(/fixture-rows|store/);
  });
});
