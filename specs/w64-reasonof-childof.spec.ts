/**
 * w64-reasonof-childof.spec.ts — END-USER contract of the W6.4 wave
 * (plan arch-polyglot-python-microservices.md §13.104).
 *
 * The end user is every lane reading the tribunal scoreboard and the python
 * implementer converging the declaration plane. This wave censuses the last
 * two uncensused declarative families — @ReasonOf (the column that persists
 * WHY a parent field changed, bound class-internally) and @PartitionChildOf
 * (membership in a partitioned parent's atomic delete/retention unit) —
 * positive derivation and refusal plane together, per the ratified wave
 * doctrine. After this wave every declarative family except default/defaultSql
 * is measured on both planes.
 *
 * End-user truth encoded here:
 *  1. the golden corpus carries 60 cases — 20 positive + 40 negative;
 *  2. the ts reference is measured green on all 60;
 *  3. python is measured on the same census — frontier public;
 *  4. the public scoreboard row shows the full census per-case;
 *  5. continuity: pre-wave cases keep their exact outcome shape.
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

describe("W6.4 — reason-of and partition-child-of censused on both planes", () => {
  test("the golden corpus carries 60 cases — every W6.4 scenario present with its shape", () => {
    const v = vectors();
    expect(v.cases.length).toBe(60);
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
    const positives = v.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    expect(positives.length).toBe(20);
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

  test("ts reference measured green on the full census — 60/60", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 60, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(60);
    expect(report.totals.fail).toBeGreaterThanOrEqual(40);
  });

  test("the public scoreboard shows the complete census — 60 cases in the matrix row", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row.cases.length).toBe(60);
    expect(row.totals).toEqual({ pass: 60, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of [...W64_POSITIVE_IDS, ...W64_NEGATIVE_IDS]) {
      expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
    }
  });

  test("continuity — pre-wave outcomes did not move", () => {
    const v = vectors();
    const sample = v.cases.find((c: { id: string }) => c.id === "partition-retention/time-axis-lifecycle");
    expect(sample.outcome.tableName).toBe("probe_partitioned");
    expect(sample.outcome.thrown).toBeUndefined();
    const neg = v.cases.find((c: { id: string }) => c.id === "retention/off-partition-column");
    expect(neg.outcome.thrown).toContain("@Retention must sit on the @Partition column");
  });
});
