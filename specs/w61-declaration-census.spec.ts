/**
 * W6.1 — declaration-plane census completion: the END-USER truth.
 *
 * What the user owns after this wave: the conformance frontier of the whole
 * declarative vocabulary is MEASURED and public — clone, deletable, ownership,
 * partition/retention, index, foreign-key, audit-trail, events-config join
 * the eight original families. The matrix row entity-meta-derivation carries
 * 17 cases; the TS reference derivation is green on all of them (it produces
 * every fact — probed); python is measured-red: the tribunal's condemnation
 * of the frontier doubles in coverage, never in noise.
 *
 * Contract honesty: the golden corpus is produced ONLY by real extraction
 * through getEntityPersistenceMeta on materialized decorator classes —
 * pure derivation, zero volatile content, echo-proof by construction
 * (the declaration space is open).
 *
 * EVOLUTION (W-DERIV.1, 2026-12-22): the derivation wave this census
 * condemned has LANDED — python is byte-conformant on the whole surface.
 * The measured-red assertions flipped to green regression witnesses.
 *
 * EVOLUTION (W6.2, same evening): the refusal plane joined the census —
 * 16 negative scenarios on top of the 17 positive ones: totals are now 33.
 * Also repaired a latent vacuity of this very spec: it read the ts report
 * from a `.ts.json` path NO current machinery writes (a stale artifact made
 * it pass coincidentally) — the canonical ts report is `<surface>.json`,
 * same as the matrix itself reads.
 *
 * EVOLUTION (W6.3, same evening): presence-invariant pattern ratified — this
 * spec now asserts presence and measured truth of ITS OWN scenarios, never
 * global exact totals (owned by the current wave spec alone). Also repaired
 * a second latent vacuity: the python assertions read pass/ok/result keys
 * that harness reports NEVER carry — the verdict key is `verdict`. The old
 * shape passed even if python flipped green: vacuous condemnation.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const OUT = "harness/out/compliance";
const NEW_SCENARIOS = [
  "clone-field/clone-type-binding",
  "deletable-field/deletion-tracking",
  "ownership-edge/user-binding",
  "partition-retention/time-axis-lifecycle",
  "index/naming-derivation",
  "foreign-key/physical-constraint",
  "audit-trail/class-level-facts",
  "events-config/except-list",
  "events-config/full-opt-out",
];

function report(lang: string) {
  // the canonical artifact names the machinery writes: `<surface>.json` for
  // the ts reference, `<surface>.py.json` for python (build-compliance.ts:130/142)
  const suffix = lang === "ts" ? "" : `.${lang}`;
  return JSON.parse(readFileSync(`${OUT}/entity-meta-derivation${suffix}.json`, "utf8"));
}

describe("W6.1 — declaration census completion, frontier doubled and public", () => {
  test("ts derivation green on every W6.1 positive scenario — the reference produces every fact", () => {
    const ts = report("ts");
    expect(ts.totals.fail).toBe(0);
    for (const id of NEW_SCENARIOS) {
      const c = ts.cases.find((x: { id: string }) => x.id === id);
      expect(c, `ts measurement missing ${id}`).toBeDefined();
      expect(c.verdict, `ts must pass ${id}`).toBe("pass");
    }
  });

  test("python measured green on the whole frontier — the wave landed (W-DERIV.1 evolution, see header)", () => {
    const py = report("py");
    // EVOLUTION (W-DERIV.1): python derives the whole surface byte-exact —
    // this assertion was the designed-red condemnation; it is now the
    // permanent regression witness. A fail here is a derivation drift.
    const cases = py.cases ?? [];
    for (const id of NEW_SCENARIOS) {
      const c = cases.find((x: { id: string }) => x.id === id);
      expect(c, `python case ${id} must exist in the measurement`).toBeDefined();
      expect(c.verdict, `python must be measured-GREEN on ${id} — a fail here is a derivation drift, never noise`).toBe("pass");
    }
  });

  test("the golden corpus carries every W6.1 positive scenario — extraction, never hand-edit", () => {
    const golden = JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
    const ids = golden.cases.map((c: { id: string }) => c.id);
    for (const id of NEW_SCENARIOS) expect(ids).toContain(id);
    // exactly the 17 positives carry meta outcomes — negatives carry thrown shapes
    const positives = golden.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    expect(positives.length).toBeGreaterThanOrEqual(17); // lower bound only — exact counts belong to the current wave spec (presence-invariant doctrine)
    expect(golden.generated_by).toContain("extract");
  });

  test("the public scoreboard shows every W6.1 scenario per-case — the honest frontier, public", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row).toBeDefined();
    expect(row.totals.fail).toBe(0);
    // EVOLUTION (W-DERIV.1): totals_py was asserted {pass: 0} — the wave
    // landed; python now passes every case of the census.
    expect(row.totals_py.fail).toBe(0);
    expect(row.totals_py.pass).toBeGreaterThanOrEqual(NEW_SCENARIOS.length);
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of NEW_SCENARIOS) expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
  });
});
