/**
 * w6-meta-derivation-visibility.spec.ts — END-USER contract of wave W6.0.
 *
 * End users: every lane of the program. The truth they must see after this
 * wave, verifiable by anyone who runs the tribunal:
 *
 *  1. A new measured surface `entity-meta-derivation` exists in the census —
 *     its golden cases are EXTRACTED from the TS reference (never hand-written)
 *     and cover the decorator vocabulary the lanes reported missing in python
 *     (evidence pack MP-05/06/07/12/14 family): fieldSecured+personalData,
 *     ianaOf pairs, seqBound sequences, writeMode, calculated, foreign keys,
 *     unique indexes, audit/deletable auto-derivation.
 *  2. The surface is TS-green by harness execution — the reference derives.
 *  3. The surface is python-designed-red: the harness MEASURES python failing
 *     these cases (python has no meta-derivation machinery — BLIND-E), the
 *     expectation file declares it, and the emitted matrix.md shows the red
 *     tile to every reader. Non-conformity is SIGNALED, not invisible.
 *     EVOLUTION (W-DERIV.1, 2026-12-22): the wave this spec condemned has
 *     LANDED — the python derivation machine is byte-conformant (66/66) and
 *     this witness flipped: assertions now guard the green truth. Same
 *     census, same extraction, same echo-proof construction.
 *  4. The measurement is echo-proof by construction: testees receive the
 *     entity DECLARATION as input data and must derive — no constant can be
 *     served, because the declaration space is open.
 */
import { test, expect } from "bun:test";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const VECTORS = "golden/entity-meta-derivation/vectors.json";
const REGISTRY = "registry/test-cases.json";
const EXPECTATIONS = "registry/expectations.json";
const MATRIX_MD = "compliance/matrix.md";

function harness(vectors: string, testee: string): { pass: number; fail: number; raw: string } {
  const out = `reports/w6-probe-${process.pid}.json`;
  const r = spawnSync("bun", ["harness/run.ts", vectors, testee, out], { encoding: "utf8", timeout: 300_000 });
  if (r.status !== 0 && !existsSync(out)) return { pass: 0, fail: -1, raw: (r.stderr ?? "").slice(0, 400) };
  const rep = JSON.parse(readFileSync(out, "utf8")) as { totals?: { pass: number; fail: number } };
  return { pass: rep.totals?.pass ?? 0, fail: rep.totals?.fail ?? -1, raw: "" };
}

test("W6-1: golden corpus exists, extracted not hand-written, and covers the MP decorator vocabulary", () => {
  expect(existsSync(VECTORS)).toBe(true);
  const d = JSON.parse(readFileSync(VECTORS, "utf8")) as { surface: string; generated_by: string; cases: { id: string }[] };
  expect(d.surface).toBe("entity-meta-derivation");
  expect(d.generated_by).toContain("extract");
  const ids = d.cases.map((c) => c.id).join(" ");
  for (const marker of ["field-secured", "iana-pair", "sequence-field", "write-once", "calculated", "foreign-key", "audit-autoderive"]) {
    expect(ids).toContain(marker);
  }
});

test("W6-2: the census registry counts the surface — machine coherence", () => {
  const reg = JSON.parse(readFileSync(REGISTRY, "utf8")) as { cases: { surface: string }[] };
  const n = reg.cases.filter((c) => c.surface === "entity-meta-derivation").length;
  expect(n).toBeGreaterThanOrEqual(7);
});

test("W6-3: TS reference passes every case — the derivation exists and is measured", () => {
  const r = harness(VECTORS, "harness/testees/ts/entity-meta-derivation-testee.ts");
  expect(r.fail).toBe(0);
  expect(r.pass).toBeGreaterThanOrEqual(7);
});

test("W6-4: python is MEASURED GREEN — the derivation wave landed (W-DERIV.1 evolution, see header)", () => {
  // EVOLUTION (W-DERIV.1, 2026-12-22): this assertion was the designed-red
  // condemnation (`fail >= 1`). The python meta-derivation machine was ported
  // byte-exact — the witness is now the permanent regression guard: any fail
  // here is a derivation drift, never a moved frontier.
  const r = harness(VECTORS, "harness/testees/py/entity-meta-derivation-testee.py");
  expect(r.fail).toBe(0);
  expect(r.pass).toBeGreaterThanOrEqual(66);
});

test("W6-5: expectation declares green with the closure note — governance coherence (W-DERIV.1 evolution)", () => {
  // EVOLUTION (W-DERIV.1): the expectation was designed-red with the W6 wave
  // note; the wave landed and the declaration flipped — a red measurement
  // now fails the oracle immediately, per the semantics declaration.
  const e = JSON.parse(readFileSync(EXPECTATIONS, "utf8")) as { languages: { py: { surfaces: Record<string, { verdict: string; note?: string }> } } };
  expect(e.languages.py.surfaces["entity-meta-derivation"]?.verdict).toBe("green");
  expect(e.languages.py.surfaces["entity-meta-derivation"]?.note ?? "").toContain("W-DERIV.1");
});

test("W6-6: the emitted matrix shows the red tile — the signal every lane reads", () => {
  expect(existsSync(MATRIX_MD)).toBe(true);
  const md = readFileSync(MATRIX_MD, "utf8");
  const row = md.split("\n").find((l) => l.includes("entity-meta-derivation"));
  expect(row).toBeDefined();
  expect(row).not.toContain("++");
});
