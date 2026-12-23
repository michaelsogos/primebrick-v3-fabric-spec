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
 * target rules.
 *
 * EVOLVED in W6.4 to the presence-invariant wavespec pattern (ratified in
 * W6.3 itself): a wave spec asserts the PRESENCE and measured truth of its
 * own scenarios — never exact global census totals, which belong to the
 * current wave's spec alone. The wave truth encoded here:
 *  1. every W6.3 scenario is present in the golden corpus with its frozen
 *     refusal shape;
 *  2. the ts reference passes every W6.3 scenario in the measurement;
 *  3. python is measured on every W6.3 scenario — frontier public;
 *  4. the public scoreboard carries every W6.3 scenario per-case;
 *  5. continuity: pre-wave cases keep their exact outcome shape.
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
  test("the golden corpus carries every W6.3 negative with its frozen refusal", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of W63_NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
      expect(c!.outcome.thrown!.length, `${id} refusal must be a real contract message`).toBeGreaterThan(40);
    }
  });

  test("ts reference passes every W6.3 scenario in the measurement", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals.fail).toBe(0);
    for (const id of W63_NEGATIVE_IDS) {
      const c = report.cases.find((x: { id: string }) => x.id === id) as { verdict: string } | undefined;
      expect(c, `ts measurement missing ${id}`).toBeDefined();
      expect(c!.verdict, `ts must pass ${id}`).toBe("pass");
    }
  });

  test("python is measured green on every W6.3 scenario — the refusal plane landed (W-DERIV.1 evolution)", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    // EVOLUTION (W-DERIV.1): the derivation wave landed — python rejects the
    // invalid combinations byte-exact. This assertion was the designed-red
    // condemnation; it is now the permanent regression witness.
    for (const id of W63_NEGATIVE_IDS) {
      const c = report.cases.find((x: { id: string }) => x.id === id) as { verdict: string } | undefined;
      expect(c, `python case ${id} must exist in the measurement`).toBeDefined();
      expect(c!.verdict, `python must be measured-GREEN on ${id} — a fail here is a validation drift, never noise`).toBe("pass");
    }
  });

  test("the public scoreboard carries every W6.3 scenario per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row).toBeDefined();
    expect(row.totals.fail).toBe(0);
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W63_NEGATIVE_IDS) expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
  });

  test("continuity — pre-wave outcomes did not move", () => {
    const v = vectors();
    const sample = v.cases.find((c: { id: string }) => c.id === "partition-retention/time-axis-lifecycle");
    expect(sample.outcome.tableName).toBe("probe_partitioned");
    expect(sample.outcome.thrown).toBeUndefined();
    // and a W6.2 negative keeps its refusal byte-exact
    const neg = v.cases.find((c: { id: string }) => c.id === "retention/off-partition-column");
    expect(neg.outcome.thrown).toContain("@Retention must sit on the @Partition column");
  });
});
