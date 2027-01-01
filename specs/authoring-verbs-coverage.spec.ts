/**
 * authoring-verbs-coverage.spec — the permanent coverage alarm for the four
 * authoring verbs closure (py-authoring-verbs-closure program, task 6).
 *
 * The ratified axiom: "ciò che è rilasciato in TS è rilasciato in python".
 * The verbs exist in both authoring chains — but conformance is the only
 * permanent condemnation. This spec asserts the golden surfaces COVER the
 * verbs — a coverage regression (cases dropped, extraction hand-edited)
 * fails here before any tribunal runs:
 *
 *   events / foreign_key / relation  → entity-authoring-parity cases
 *   depends_on validation            → entity-meta-merge negative cases
 *
 * Byte-exactness itself is the harness tribunal's contract; this spec is
 * the coverage gate in front of it.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

function casesOf(path: string): { id: string; outcome: unknown }[] {
  const v = JSON.parse(readFileSync(path, "utf-8"));
  return v.cases ?? v;
}

const parity = casesOf("golden/entity-authoring-parity/vectors.json");
const merge = casesOf("golden/entity-meta-merge/vectors.json");

describe("authoring-parity covers the closure verbs", () => {
  test("events opt-out — at least one census entity declares events:false", () => {
    const hit = parity.filter((c) => {
      const outcome = JSON.stringify(c.outcome);
      return outcome.includes('"events":false') || outcome.includes('"events": false');
    });
    expect(hit.length).toBeGreaterThanOrEqual(1);
  });

  test("events except-form — at least one census entity declares events:{except:[...]}", () => {
    const hit = parity.filter((c) => JSON.stringify(c.outcome).includes('"except"'));
    expect(hit.length).toBeGreaterThanOrEqual(1);
  });

  test("foreign_key — at least one census entity resolves foreignKeys", () => {
    const hit = parity.filter((c) => {
      const outcome = c.outcome as { foreign_keys?: unknown[] };
      return Array.isArray(outcome?.foreign_keys) && outcome.foreign_keys.length > 0;
    });
    expect(hit.length).toBeGreaterThanOrEqual(1);
  });

  test("relation — at least one census entity carries the facet AND the derived pair index", () => {
    const hit = parity.filter((c) => {
      const outcome = c.outcome as { relation?: unknown; indexes?: { name?: string }[] };
      const hasFacet = outcome?.relation !== null && outcome?.relation !== undefined;
      const hasPair = (outcome?.indexes ?? []).some((i) => (i.name ?? "").endsWith("_pair_uq"));
      return hasFacet && hasPair;
    });
    expect(hit.length).toBeGreaterThanOrEqual(1);
  });
});

describe("entity-meta-merge covers depends_on validation negatives", () => {
  function thrownCasesMatching(fragment: string): number {
    return merge.filter((c) => {
      const outcome = c.outcome as { kind?: string; error?: string };
      return outcome?.kind === "thrown" && (outcome?.error ?? "").includes(fragment);
    }).length;
  }

  test("pivot must be a physical column — negative extracted", () => {
    expect(thrownCasesMatching("must name a physical column on the entity class")).toBeGreaterThanOrEqual(1);
  });

  test("hidden pivot forbidden for interactive facets — negative extracted", () => {
    expect(thrownCasesMatching("names a hidden column")).toBeGreaterThanOrEqual(1);
  });

  test("filter_field only on ref-typed columns — negative extracted", () => {
    expect(thrownCasesMatching('declares depends_on.filter_field on type')).toBeGreaterThanOrEqual(1);
  });
});
