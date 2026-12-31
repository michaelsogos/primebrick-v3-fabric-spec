/**
 * python migration-outcomes conformance — the END-USER result of WP6.
 * The migration engine is the last blank conformance surface: behavioral-
 * on-real-DB by definition (golden-format §6.7), PG-18-pinned error texts,
 * security gates fail-closed. A native python engine is conforming only
 * when the harness measures it green against the SAME golden vectors the
 * TS reference passes — never by inspection, never by import success.
 *
 * RED-first: the spec exists before the implementation; baseline is
 * honestly red until the port exists and is measured.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const REPORT = "harness/out/compliance/migration-outcomes.py.json";
const VECTORS = "golden/migrations/vectors.json";

describe("python migration-outcomes — measured conformance on real PG (WP6)", () => {
  test("the python migrations testee exists and is a real file", () => {
    expect(existsSync("harness/testees/py/migrations-testee.py")).toBe(true);
  });

  test("a fresh conformance report exists from an actual harness execution", () => {
    expect(existsSync(REPORT), "run the harness: bun harness/run.ts golden/migrations/vectors.json harness/testees/py/migrations-testee.py harness/out/compliance/migration-outcomes.py.json").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(typeof r.started_at).toBe("string");
  });

  test("every one of the 11 golden cases is measured — none skipped, none dropped", () => {
    const v = JSON.parse(readFileSync(VECTORS, "utf8"));
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.cases.length).toBe(v.cases.length);
    expect(v.cases.length).toBe(11);
    for (const c of v.cases) {
      expect(r.cases.map((x: { id: string }) => x.id), `case ${c.id} missing`).toContain(c.id);
    }
  });

  test("every case passes — including PG error texts, security gates, registry projections", () => {
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    const failed = r.cases.filter((c: { verdict: string }) => c.verdict !== "pass");
    expect(failed.map((c: { id: string }) => c.id)).toEqual([]);
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBe(11);
  });
});
