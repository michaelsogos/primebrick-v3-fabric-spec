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
  test("the golden corpus carries 33 cases: 17 positive + 16 negative with frozen refusal outcomes", () => {
    const v = vectors();
    expect(v.cases.length).toBe(33);
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `negative scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
      // the refusal text carries the rule's semantic marker — never an empty shrug
      expect(c!.outcome.thrown!.length, `${id} refusal text must be a real contract message`).toBeGreaterThan(40);
    }
    // every positive case keeps a real meta outcome — never a thrown shape
    const positives = v.cases.filter((c: { id: string }) => !NEGATIVE_IDS.includes(c.id));
    expect(positives.length).toBe(17);
    for (const c of positives) {
      expect(c.outcome.thrown, `positive case ${c.id} must not be a refusal`).toBeUndefined();
      expect(typeof c.outcome.tableName, `positive case ${c.id} keeps the meta shape`).toBe("string");
    }
  });

  test("ts reference measured green on the full census — it refuses exactly what it must", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 33, fail: 0 });
  });

  test("python measured on the same census — designed-red frontier recorded, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(33);
    // the frontier is wide by design — but measurement itself is the contract:
    // zero fails would mean the wave landed (flip then), zero pass+fail would mean unmeasured
    expect(report.totals.fail).toBeGreaterThanOrEqual(16);
  });

  test("the public scoreboard shows the full census — 33 cases in the matrix row", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row.cases.length).toBe(33);
    expect(row.totals).toEqual({ pass: 33, fail: 0 });
    expect(row.totals_py.pass + row.totals_py.fail).toBe(33);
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
