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
  return JSON.parse(readFileSync(`${OUT}/entity-meta-derivation.${lang}.json`, "utf8"));
}

describe("W6.1 — declaration census completion, frontier doubled and public", () => {
  test("ts derivation green on the complete declarative census — 17/17", () => {
    const ts = report("ts");
    expect(ts.totals).toEqual({ pass: 17, fail: 0 });
  });

  test("python measured-red on exactly the frontier it does not derive — the census is condemnation, never noise", () => {
    const py = report("py");
    // python fails the whole surface today (designed-red, W6.0) — the new
    // scenarios must be measured-failing too, each with its own diff detail.
    const cases = py.cases ?? [];
    for (const id of NEW_SCENARIOS) {
      const c = cases.find((x: { name?: string; id?: string }) => (x.name ?? x.id)?.endsWith(id));
      expect(c, `python case ${id} must exist in the measurement`).toBeDefined();
      const passed = c.pass ?? c.ok ?? (c.result === "pass");
      expect(passed, `python must be measured-RED on ${id} — a pass here means the frontier moved (update expectations!) or the measurement is vacuous`).toBe(false);
    }
  });

  test("the golden corpus carries exactly the 17 censused scenarios — extraction, never hand-edit", () => {
    const golden = JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
    expect(golden.cases.length).toBe(17);
    const ids = golden.cases.map((c: { id: string }) => c.id);
    for (const id of NEW_SCENARIOS) expect(ids).toContain(id);
    expect(golden.generated_by).toContain("extract");
  });

  test("the public scoreboard shows the doubled frontier — 17 cases in the matrix row", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row).toBeDefined();
    expect(row.cases.length).toBe(17);
    // ts green, py measured-red — the honest frontier, public
    expect(row.totals).toEqual({ pass: 17, fail: 0 });
    expect(row.totals_py.pass).toBe(0);
  });
});
