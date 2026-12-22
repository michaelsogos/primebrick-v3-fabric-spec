/**
 * w64-reasonof-childof.spec.ts — END-USER contract of the W6.4 wave
 * (plan arch-polyglot-python-microservices.md §13.104).
 *
 * The end user is every lane reading the tribunal scoreboard and the python
 * implementer converging the declaration plane. This wave censused the last
 * two uncensused declarative families — @ReasonOf (the column that persists
 * WHY a parent field changed, bound class-internally) and @PartitionChildOf
 * (membership in a partitioned parent's atomic delete/retention unit) —
 * positive derivation and refusal plane together.
 *
 * EVOLVED in W6.5 to the presence-invariant wavespec pattern: a wave spec
 * asserts the PRESENCE and measured truth of its own scenarios — never exact
 * global census totals, which belong to the current wave's spec alone.
 * The wave truth encoded here:
 *  1. every W6.4 scenario is present in the golden corpus with its shape;
 *  2. the positive derivations carry the family facts;
 *  3. the ts reference passes every W6.4 scenario in the measurement;
 *  4. python is measured on every W6.4 scenario — frontier public;
 *  5. the public scoreboard carries every W6.4 scenario per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
const W64_POSITIVE_IDS = [
  "reason-of/reason-binding",
  "partition-child-of/child-binding",
  "partition-child-of/custom-parent-ref",
];
const W64_NEGATIVE_IDS = [
  "reason-of/combined-with-sequence", "reason-of/on-facet-column", "reason-of/non-text-storage",
  "reason-of/non-nullable", "reason-of/parent-missing", "reason-of/double-binding",
  "reason-of/self-binding", "reason-of/empty-parent",
  "partition-child-of/ref-not-column", "partition-child-of/parentref-not-column",
  "partition-child-of/parent-not-entity",
];
const W64_ALL = [...W64_POSITIVE_IDS, ...W64_NEGATIVE_IDS];

describe("W6.4 — reason-of and partition-child-of censused on both planes", () => {
  test("the golden corpus carries every W6.4 scenario with its shape", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of W64_POSITIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(c!.outcome.thrown, `${id} must be a positive derivation`).toBeUndefined();
    }
    for (const id of W64_NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
      expect(c!.outcome.thrown!.length, `${id} refusal must be a real contract message`).toBeGreaterThan(40);
    }
  });

  test("the positive derivations carry the family facts — reasonOf binding and partitionChildOf block", () => {
    const v = vectors();
    const ro = v.cases.find((c: { id: string }) => c.id === "reason-of/reason-binding");
    expect(ro.outcome.columns["deleted_at_reason"].reasonOf).toBe("deleted_at");
    const child = v.cases.find((c: { id: string }) => c.id === "partition-child-of/child-binding");
    expect(child.outcome.partitionChildOf).toMatchObject({
      parentTable: "probe_pcparent", refColumn: "parent_uuid", parentRefColumn: "uuid",
    });
    const custom = v.cases.find((c: { id: string }) => c.id === "partition-child-of/custom-parent-ref");
    expect(custom.outcome.partitionChildOf.parentRefColumn).toBe("code");
  });

  test("ts reference passes every W6.4 scenario in the measurement", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals.fail).toBe(0);
    for (const id of W64_ALL) {
      const c = report.cases.find((x: { id: string }) => x.id === id) as { verdict: string } | undefined;
      expect(c, `ts measurement missing ${id}`).toBeDefined();
      expect(c!.verdict, `ts must pass ${id}`).toBe("pass");
    }
  });

  test("python is measured green on every W6.4 scenario — the wave landed (W-DERIV.1 evolution)", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    // EVOLUTION (W-DERIV.1): reason-of and partition-child-of derive
    // byte-exact in python — the designed-red condemnation is now the
    // permanent regression witness. A fail here is a derivation drift.
    for (const id of W64_ALL) {
      const c = report.cases.find((x: { id: string }) => x.id === id) as { verdict: string } | undefined;
      expect(c, `python case ${id} must exist in the measurement`).toBeDefined();
      expect(c!.verdict, `python must be measured-GREEN on ${id} — a fail here is a derivation drift, never noise`).toBe("pass");
    }
  });

  test("the public scoreboard carries every W6.4 scenario per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row).toBeDefined();
    expect(row.totals.fail).toBe(0);
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W64_ALL) expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
  });
});
