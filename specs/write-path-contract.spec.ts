/**
 * write-path behavioral contract — the END-USER result of WP2-write W1.
 * The conformance matrix measures generated SQL text and type conversions,
 * but never EXECUTION: audit rows, version guards, conflict enforcement and
 * delta computation are the enforcement heart of the platform and the only
 * major behavioral surface still unmeasured. This surface closes that gap:
 * scenarios execute real write operations through the reference Repository
 * on live PG — outcomes projected and volatile-masked per contract, never
 * assumed, never inspected.
 *
 * RED-first: the golden, extraction, driver and oracle do not exist yet.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/write-path/vectors.json";
const TS_TESTEE = "harness/testees/ts/write-testee.ts";
const REPORT = "harness/out/report-write-path-ts.json";

describe("write-path behavioral contract — extraction and measured oracle (W1)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/write-path/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("write-path");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(8);
    for (const c of v.cases) {
      expect(typeof c.id).toBe("string");
      expect(c.input?.op?.kind, `case ${c.id} missing measured op`).toBeTruthy();
      expect(c.outcome?.kind, `case ${c.id} missing outcome kind`).toMatch(/^(returned|thrown)$/);
    }
  });

  test("the typescript reference testee exists", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("the oracle is measured green — real execution on live PG, never assumed", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBeGreaterThanOrEqual(8);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("volatile masking is honest — no raw uuidv7 or wall-clock timestamps leak into outcomes", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    // outcomes only: inputs legitimately carry fixture constants. Any uuidv7-shaped
    // string inside an outcome must be a positional mask, never a raw value.
    for (const c of v.cases) {
      const raw = JSON.stringify(c.outcome).replace(/<(uuid|ts)-\d+>/g, "");
      expect(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/.test(raw)).toBe(false);
    }
  });
});

describe("write-path python port — measured oracle and matrix wiring (W2)", () => {
  const PY_TESTEE = "harness/testees/py/write-testee.py";
  const PY_REPORT = "harness/out/report-write-path-py.json";

  test("the python write testee exists", () => {
    expect(existsSync(PY_TESTEE), "harness/testees/py/write-testee.py missing — W2 port not implemented").toBe(true);
  });

  test("the python port is measured green — same scenarios, same outcomes, real PG", () => {
    expect(existsSync(PY_REPORT), "run the harness against the py testee").toBe(true);
    const r = JSON.parse(readFileSync(PY_REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("write-path is wired in the compliance matrix with both languages measured", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split("\n").find((l) => l.startsWith("| write-path"));
    expect(row, "write-path row missing from conformance matrix").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
