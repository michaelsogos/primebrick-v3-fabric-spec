/**
 * oracle-repair.spec.ts — END-USER contract of the oracle repair wave
 * (2026-12-20, plan arch-polyglot-python-microservices.md §13.95+).
 *
 * The end user here is every lane reading the tribunal scoreboard. The wave
 * repaired oracle NOISE (stale cs constants after the ratified CS-W02
 * expansion; the boot-env fixture broken by the ratified sync→async sdk
 * conversion; the manifest surface list lagging the W6.0 35th surface) and
 * — by removing the noise — exposed one TRUE POSITIVE the tribunal must
 * keep condemning until the owning lane completes the migration correctly:
 *
 *   logger-format ts is measured RED on the three meta-inspect cases.
 *   Bun.inspect colorized output is intrinsically incapable of producing the
 *   ratified byte contract (probed: redundant nested resets, dimmed
 *   punctuation, double quotes, single-line arrays — noise no language can
 *   implement sanely). python conforms to the designed contract byte-exact;
 *   the ts reference currently does not. The inversion is the tribunal
 *   working, never noise to silence.
 *
 * EVOLUTION (same-day, logger-fix wave §13.98): the inversion is CLOSED.
 * The sdk logger gained the deterministic formatter (port of the python
 * reference) and ts is measured green 15/15 — the assertions below encode
 * the post-closure truth. The cs all-green assertion is unchanged: it is
 * correct enforcement, currently red on the cs lane's schema-domain
 * testee regression (foreign debt, never silenced here).
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const matrix = () => JSON.parse(readFileSync("compliance/matrix.json", "utf8"));

describe("oracle repair — noise eliminated, truth visible", () => {
  test("boot-env: ts green again after the fixture await repair, py still green — semantic contract unchanged", () => {
    const s = matrix().surfaces.find((x: { surface: string }) => x.surface === "microservice-boot-env");
    expect(s.totals_ts ?? s.totals).toEqual({ pass: 9, fail: 0 });
    expect(s.totals_py).toEqual({ pass: 9, fail: 0 });
  });

  test("cs expansion is real and visible: exactly the ratified surfaces carry container measurement, all green", () => {
    // registration-after-the-fact record, same doctrine as build-compliance
    // CS_TESTEES: a surface joins exactly when its real containerized execution
    // is already green — entity-meta-derivation is the CS-W03 batch-12 landing
    // (66/66 byte-exact, attribute path proven end-to-end).
    const withCs = matrix().surfaces.filter((x: { totals_cs?: unknown }) => x.totals_cs != null).map((x: { surface: string }) => x.surface).sort();
    expect(withCs).toEqual(["entity-meta-derivation", "ext-json", "fabric-crypto", "schema-domain", "type-mapping"]);
    for (const x of matrix().surfaces) {
      if (x.totals_cs != null) expect(x.totals_cs.fail, `${x.surface} cs must be all-green`).toBe(0);
    }
  });

  test("logger-format inversion CLOSED by the logger-fix wave — ts measured green byte-exact like python", () => {
    const s = matrix().surfaces.find((x: { surface: string }) => x.surface === "logger-format");
    expect(s.totals_py).toEqual({ pass: 15, fail: 0 });
    expect(s.totals).toEqual({ pass: 15, fail: 0 });
    const tsFailCases = s.cases.filter((c: { ts: boolean | null }) => c.ts === false).map((c: { name: string }) => c.name);
    expect(tsFailCases).toEqual([]);
  });

  test("matrix.md shows the closure publicly — the scoreboard never lies", () => {
    const md = readFileSync("compliance/matrix.md", "utf8");
    const row = md.split("\n").find((l) => l.includes("logger-format") && l.startsWith("|"));
    expect(row).toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim()).filter((c) => c !== "");
    expect(cells[1], "ts cell must carry the measured green — inversion closed").toBe("+");
    expect(cells[2], "py cell must carry the conforming green").toBe("+");
    const bootRow = md.split("\n").find((l) => l.includes("microservice-boot-env") && l.startsWith("|"));
    const bootCells = bootRow!.split("|").map((c) => c.trim()).filter((c) => c !== "");
    expect(bootCells[1]).toBe("+");
  });
});
