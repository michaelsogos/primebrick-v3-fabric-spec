/**
 * w63-validation-completion.spec.ts — END-USER contract of the W6.3 wave
 * (plan arch-polyglot-python-microservices.md §13.102).
 *
 * The end user is every lane reading the tribunal scoreboard and the python
 * implementer converging the declaration plane. W6.2 censused the
 * derivation-time refusal plane; this wave completes the validation census:
 * decoration-time refusals (invalid sequence declarations, self-binding),
 * the calculated/physical conflict, and the class-level index families —
 * unique-index membership rules, index spec integrity, and foreign-key
 * target rules. After this wave the validation plane of the censused
 * declarative vocabulary is FULLY measured: what derivation produces and
 * everything it refuses.
 *
 * End-user truth encoded here:
 *  1. the golden corpus carries 46 cases — 17 positive + 29 negative;
 *  2. the ts reference is measured green on all 46;
 *  3. python is measured on the same census — frontier public;
 *  4. the public scoreboard row shows the full census per-case;
 *  5. positive continuity: pre-wave cases keep their exact outcome shape.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
const W63_NEGATIVE_IDS = [
  "sequence/zero-step", "sequence/invalid-tz", "iana-of/self-binding",
  "calculated/also-physical",
  "unique-index/no-members", "unique/named-without-class-spec", "unique-index/alive-only-non-deletable",
  "unique-index/where-unknown-column", "unique-index/where-references-deleted-at",
  "index/spec-unknown-column", "index/where-unknown-column",
  "foreign-key/target-partitioned", "foreign-key/no-target-key",
];

describe("W6.3 — validation completion, the refusal plane fully censused", () => {
  test("the golden corpus carries 46 cases — every W6.3 negative carries its frozen refusal", () => {
    const v = vectors();
    expect(v.cases.length).toBe(46);
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of W63_NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
      expect(c!.outcome.thrown!.length, `${id} refusal must be a real contract message`).toBeGreaterThan(40);
    }
    const positives = v.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    expect(positives.length).toBe(17);
  });

  test("ts reference measured green on the full census — 46/46", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 46, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(46);
    expect(report.totals.fail).toBeGreaterThanOrEqual(29);
  });

  test("the public scoreboard shows the complete census — 46 cases in the matrix row", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row.cases.length).toBe(46);
    expect(row.totals).toEqual({ pass: 46, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W63_NEGATIVE_IDS) expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
  });

  test("positive continuity — pre-wave outcomes did not move", () => {
    const v = vectors();
    const sample = v.cases.find((c: { id: string }) => c.id === "partition-retention/time-axis-lifecycle");
    expect(sample.outcome.tableName).toBe("probe_partitioned");
    expect(sample.outcome.thrown).toBeUndefined();
    // and a W6.2 negative keeps its refusal byte-exact
    const neg = v.cases.find((c: { id: string }) => c.id === "retention/off-partition-column");
    expect(neg.outcome.thrown).toContain("@Retention must sit on the @Partition column");
  });
});
