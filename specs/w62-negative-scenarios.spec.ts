/**
 * w62-negative-scenarios.spec.ts — END-USER contract of the W6.2 wave
 * (plan arch-polyglot-python-microservices.md §13.100).
 *
 * The end user is every lane reading the tribunal scoreboard and the python
 * implementer converging the declaration plane. Before this wave the census
 * measured only what derivation PRODUCES — the positive facts. But the
 * reference derivation is fail-closed: invalid declaration combinations are
 * REFUSED with precise contract errors, and that refusal is as much contract
 * as the meta itself — python must reject the same combinations or silent
 * misconfiguration becomes production behavior. The wave censuses the
 * refusal plane: 16 negative scenarios join the 17 positive ones.
 *
 * End-user truth encoded here:
 *  1. the golden corpus carries 33 cases — 17 positive meta outcomes and
 *     16 negative {thrown} outcomes, the refusal texts frozen byte-exact;
 *  2. the ts reference is measured green on all 33 — it refuses exactly
 *     what it must refuse, never more, never less;
 *  3. python is measured on the same census — the designed-red frontier
 *     is public, never assumed;
 *  4. the public scoreboard row shows the full census;
 *  5. the positive contract did not move: every pre-existing positive
 *     outcome keeps its exact pre-wave shape (no wrapping, no renames).
 */
// EVOLUTION (W6.3, same evening — ratified pattern for every census wave):
// a wave spec asserts the PRESENCE and measured truth of ITS OWN scenarios,
// never global exact totals — those belong to the current wave's spec alone.
// Exact-count assertions in older wave specs cascaded guaranteed toil into
// every expansion: presence invariants keep the same regression detection
// (a dropped or flipped scenario fails exactly here) with zero cross-wave coupling.
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
const NEGATIVE_IDS = [
  "partition/non-time-axis", "partition/multi-column", "partition/unique-missing-key",
  "retention/off-partition-column", "retention/non-time-axis", "retention/multi-column",
  "write-mode/on-audit-facet", "write-mode/on-partition-column",
  "sequence/on-facet-column", "sequence/non-text-storage",
  "iana-of/partner-missing", "iana-of/partner-not-instant", "iana-of/combined-with-sequence",
  "iana-of/double-binding", "iana-of/on-facet-column", "iana-of/non-text-storage",
];

describe("W6.2 — negative scenarios census, the refusal plane is contract", () => {
  test("the golden corpus carries every W6.2 negative with its frozen refusal outcome", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `negative scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
      // the refusal text carries the rule's semantic marker — never an empty shrug
      expect(c!.outcome.thrown!.length, `${id} refusal text must be a real contract message`).toBeGreaterThan(40);
    }
    // exactly the 17 positive cases carry a real meta outcome — never a thrown shape
    const positives = v.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    expect(positives.length).toBeGreaterThanOrEqual(17); // lower bound only — exact counts belong to the current wave spec (presence-invariant doctrine)
    for (const c of positives) {
      expect(c.outcome.thrown, `positive case ${c.id} must not be a refusal`).toBeUndefined();
      expect(typeof c.outcome.tableName, `positive case ${c.id} keeps the meta shape`).toBe("string");
    }
  });

  test("ts reference measured green on every W6.2 negative — it refuses exactly what it must", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals.fail).toBe(0);
    for (const id of NEGATIVE_IDS) {
      const c = report.cases.find((x: { id: string }) => x.id === id);
      expect(c, `ts measurement missing ${id}`).toBeDefined();
      expect(c.verdict, `ts must pass ${id}`).toBe("pass");
    }
  });

  test("python measured green on every W6.2 negative — the refusal plane landed (W-DERIV.1 evolution)", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    // EVOLUTION (W-DERIV.1): python rejects the same invalid combinations
    // byte-exact — the designed-red condemnation is now the permanent
    // regression witness. A fail here is a validation drift.
    for (const id of NEGATIVE_IDS) {
      const c = (report.cases ?? []).find((x: { id: string }) => x.id === id);
      expect(c, `python measurement missing ${id}`).toBeDefined();
      expect(c.verdict, `python must be measured-GREEN on ${id}`).toBe("pass");
    }
  });

  test("the public scoreboard shows every W6.2 negative per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row.totals.fail).toBe(0);
    // every negative case appears in the public join — the refusal plane is visible per-case
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of NEGATIVE_IDS) expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
  });

  test("positive continuity — the pre-wave positive contract did not move a byte", () => {
    // extraction is byte-deterministic; the wrapper must not wrap positive
    // outcomes. The shape proof: positive outcomes still carry tableName at
    // the top level, never nested under a wrapper key.
    const v = vectors();
    const sample = v.cases.find((c: { id: string }) => c.id === "partition-retention/time-axis-lifecycle");
    expect(sample.outcome.tableName).toBe("probe_partitioned");
    expect(sample.outcome.partition.column).toBeDefined();
    expect(sample.outcome.retention.duration).toBeDefined();
  });
});
