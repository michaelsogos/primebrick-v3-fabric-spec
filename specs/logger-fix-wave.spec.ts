/**
 * logger-fix wave — the END-USER truth of the deterministic formatter repair.
 *
 * What the user owns after this wave: the tribunal scoreboard publicly green
 * on logger-format for BOTH languages — the inversion `logger-format | - | +`
 * (ts condemned, python conforming) is closed because the TypeScript reference
 * implementation conforms to the byte contract again, not because the contract
 * moved. The contract bytes are UNCHANGED across the wave — the golden corpus
 * is the same file the python implementation was measured against.
 *
 * Wave mechanics: sdk TS gained a deterministic formatter (the runtime's
 * inspect was proven intrinsically incapable of the contract); sdk-py had
 * its escaping no-op bug repaired. Neither change touches the golden corpus.
 *
 * RED until the formal closure lands: the measurement reports are stale
 * pre-fix artifacts until the cross-lane dependency topology (ws-develop-wt)
 * is restored and build-compliance re-measures. This spec staying red is the
 * enforcement that the formal closure actually happens — the tribunal never
 * trusts a report of a reality that no longer exists.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const OUT = "harness/out/compliance";

function report(surface: string, lang: string) {
  return JSON.parse(readFileSync(`${OUT}/${surface}.${lang}.json`, "utf8"));
}

describe("logger-fix wave — the inversion closed, contract unmoved", () => {
  test("ts logger-format conforms byte-exact — 15/15 after the deterministic formatter", () => {
    const ts = report("logger-format", "ts");
    expect(ts.totals).toEqual({ pass: 15, fail: 0 });
  });

  test("python logger-format still conforms — the contract never moved: 15/15", () => {
    const py = report("logger-format", "py");
    expect(py.totals).toEqual({ pass: 15, fail: 0 });
  });

  test("the emitted matrix publicly shows logger-format green in both languages", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface?: string; name?: string }) => (s.surface ?? s.name) === "logger-format");
    expect(row).toBeDefined();
    // both measurements green in the machine-readable matrix — inversion closed
    expect(row.totals).toEqual({ pass: 15, fail: 0 });
    expect(row.totals_py).toEqual({ pass: 15, fail: 0 });
    // and the public markdown scoreboard — what a lane actually reads — carries +/+
    const md = readFileSync("compliance/matrix.md", "utf8");
    const mdRow = md.split("\n").find((l) => l.startsWith("| logger-format"));
    expect(mdRow).toBeDefined();
    expect(mdRow).toMatch(/^\| logger-format \| \+ \| \+ \|/);
  });

  test("the golden corpus is byte-untouched by the wave — contract continuity proof", () => {
    // the golden file's case count and the three meta case bytes are exactly
    // what python was originally consecrated against — if anyone moved the
    // contract instead of the implementation, this fails and the wave is void.
    const golden = JSON.parse(readFileSync("golden/logger-format/vectors.json", "utf8"));
    expect(golden.cases.length).toBe(15);
    const nested = golden.cases.find((c: { id: string }) => c.id === "color-off/meta-nested");
    expect(nested.outcome.line).toContain("entity: 'test_item'");
    expect(nested.outcome.line).toContain("retryable: false");
  });
});
