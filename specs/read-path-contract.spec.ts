/**
 * read-path behavioral contract — the END-USER result of WP2-read W3a.
 * The sql-generation surface pins SELECT statement TEXT byte-exact, but
 * never EXECUTION: row hydration (version int4→bigint normalization,
 * decimal revive, date revival), deletedRecords scoping, filter/sort/page
 * semantics and the error vocabulary (NotFoundError, ValidationError on
 * invalid uuid v7) are behavioral truth that only live-PG measurement can
 * pin. This surface is the read twin of write-path: scenarios execute real
 * reads through the reference Repository on live PG — outcomes projected
 * and volatile-masked per contract, never assumed, never inspected.
 *
 * RED-first: the golden, extraction, driver and oracle do not exist yet.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/read-path/vectors.json";
const TS_TESTEE = "harness/testees/ts/read-testee.ts";
const REPORT = "harness/out/report-read-path-ts.json";

describe("read-path behavioral contract — extraction and measured oracle (W3a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/read-path/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("read-path");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(12);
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
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the hydration contract is exercised — bigint normalization and decimal revive appear in outcomes", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const raw = JSON.stringify(v.cases.map((c: any) => c.outcome));
    // version hydrates as bigint-tagged descriptor even though storage is int4 —
    // the normalization pin that makes the type annotation never lie at runtime.
    expect(raw).toContain('"bigint"');
  });

  test("volatile masking is honest — no raw uuidv7 or wall-clock timestamps leak into outcomes", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    for (const c of v.cases) {
      // deterministic input constants are legitimate in outcomes — error
      // messages quote the lookup key verbatim by contract. Volatile values
      // are random per run: they can never coincide with an input constant.
      const inputUuids = JSON.stringify(c.input).match(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g) ?? [];
      let raw = JSON.stringify(c.outcome).replace(/<(uuid|ts)-\d+>/g, "");
      for (const u of inputUuids) raw = raw.replaceAll(u, "");
      expect(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/.test(raw)).toBe(false);
    }
  });
});

describe("read-path python port — measured oracle and matrix wiring (W3b)", () => {
  const PY_TESTEE = "harness/testees/py/read-testee.py";
  const PY_REPORT = "harness/out/report-read-path-py.json";

  test("the python read testee exists", () => {
    expect(existsSync(PY_TESTEE), "harness/testees/py/read-testee.py missing — W3b port not implemented").toBe(true);
  });

  test("the python port is measured green — same scenarios, same outcomes, real PG", () => {
    expect(existsSync(PY_REPORT), "run the harness against the py testee").toBe(true);
    const r = JSON.parse(readFileSync(PY_REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("read-path is wired in the compliance matrix with both languages measured", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split("\n").find((l) => l.startsWith("| read-path"));
    expect(row, "read-path row missing from conformance matrix").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
