/**
 * harness-migrations.spec.ts — migration-engine conformance END-USER
 * contract (M2.6). End user: the implementer of a migration-engine port
 * (any language) who runs the harness against the migration-outcomes golden
 * and reads the verdict report to learn whether their engine reproduces the
 * exact apply/check/tamper/immutability outcomes — ordering, atomicity,
 * registry state, refusal behavior — on a real PG. Persistent spec.
 *
 * Conformance for this surface requires a live PG by definition (the surface
 * is behavioral-on-real-DB): the testee executes scenarios against its own
 * fixture schema, exactly like the reference extraction.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/migrations-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/migrations-testee-corrupted.ts";
const OUT_TS = "harness/out/report-migrations-ts.json";
const OUT_CORRUPT = "harness/out/report-migrations-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/migrations/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 300_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every case carries a machine-readable scenario", () => {
  const golden = JSON.parse(readFileSync("golden/migrations/vectors.json", "utf8"));
  test("every case carries input.scenario — a replayable run sequence, never prose", () => {
    for (const c of golden.cases) {
      expect(Array.isArray(c.input.scenario), `${c.id} missing machine-readable scenario — testee cannot be driven`).toBe(true);
      expect(c.input.scenario.length).toBeGreaterThan(0);
      for (const run of c.input.scenario) {
        expect(Array.isArray(run.patches), `${c.id} run missing patches`).toBe(true);
        for (const p of run.patches) {
          expect(typeof p.name, `${c.id} patch missing name`).toBe("string");
          expect(typeof p.sql, `${c.id} patch ${p.name} missing sql content`).toBe("string");
        }
        expect(["valid", "stale", "absent"], `${c.id} run manifest state invalid`).toContain(run.manifest);
      }
    }
  });
  test("stateful lineage is self-contained — idempotent rerun embeds its boot prior", () => {
    const rerun = golden.cases.find((c: { id: string }) => c.id === "apply/idempotent-rerun");
    expect(rerun, "idempotent case missing").toBeTruthy();
    expect(rerun.input.scenario.length, "rerun case must embed the boot run as prior").toBeGreaterThanOrEqual(2);
  });
});

describe("reference TS testee — calibration on the migration-outcomes surface", () => {
  test("runner exits 0 and all 11 cases pass", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("migration-outcomes");
    expect(report.totals.pass).toBe(11);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the hard cases are exercised — immutability, review-gate resume, atomic failure, guards", () => {
    const report = readReport(OUT_TS);
    const ids = report.cases.map((c) => c.id);
    for (const id of [
      "tamper/immutable-registered-patch", "gate/requires-review-pending",
      "gate/requires-review-approved", "failure/atomic-rollback",
      "guard/first-boot-refusal", "check/pending-not-applied",
    ]) {
      expect(ids).toContain(id);
      expect(report.cases.find((c) => c.id === id)!.verdict).toBe("pass");
    }
  });
});

describe("negative-proof — a naive migration engine is condemned with evidence", () => {
  test("corrupted testee (no immutability check, no atomic registry, applies-through-failure) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    const fails = report.cases.filter((c) => c.verdict === "fail");
    expect(fails.length).toBeGreaterThan(0);
    // the immutability drift must be condemned: a naive engine re-applies or ignores the sha guard
    const imm = report.cases.find((c) => c.id === "tamper/immutable-registered-patch");
    expect(imm!.verdict, "immutability drift not condemned").toBe("fail");
  });
});

describe("surface documentation anti-drift — protocol carries migrations-run", () => {
  test("testee-protocol documents the migrations-run op and the live-PG conformance requirement", () => {
    const proto = readFileSync("harness/testee-protocol.md", "utf8");
    expect(proto).toMatch(/migrations-run/);
    expect(proto).toMatch(/live PG|real PG|behavioral-on-real-DB/);
  });
});
