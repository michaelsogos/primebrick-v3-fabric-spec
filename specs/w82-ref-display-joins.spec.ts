/**
 * w82-ref-display-joins.spec.ts — END-USER contract of the W8.2 wave
 * (plan arch-polyglot-python-microservices.md §13.114).
 *
 * The end user is anyone looking at a table of records: when a column
 * references another entity, the wire carries the human-readable DISPLAY
 * NAME next to the uuid — "Rossi SRL (C-100)", never a bare machine
 * identifier. Until this wave nothing censused that the runtime joins and
 * renders it: not the composite template rendering, not the null/orphan
 * semantics, not the honest degradation when the target never registers.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 7 cases, extraction-generated;
 *  2. the frozen outcomes carry the probed display facts — composite
 *     template verbatim, null propagation, orphan raw-uuid fallback,
 *     no-join degradation;
 *  3. volatile content positionally masked — extraction byte-stable;
 *  4. the ts reference measured green on all 7;
 *  5. python measured on the same census — frontier public;
 *  6. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/ref-display-joins/vectors.json", "utf8"));
const W82_IDS = [
  "linked/composite-template-rendered-list",
  "linked/composite-template-rendered-get",
  "null-ref/name-null-propagates",
  "orphan-ref/fallback-raw-uuid-text",
  "partial-null-token/empty-segment-rendered",
  "unregistered-target/no-join-no-name",
  "multi-ref/two-targets-same-row",
];

describe("W8.2 — ref-display-joins is a permanent censused surface", () => {
  test("the golden corpus carries the 7 display cases — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/ref-display-joins/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(7);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of W82_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen outcomes carry the probed display facts", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    const oc = (id: string) => (byId.get(id) as { outcome: Record<string, unknown> }).outcome;

    // composite template rendered verbatim — the FE-visible name
    const list = oc("linked/composite-template-rendered-list") as { result: { rows: Record<string, unknown>[] } };
    const linked = list.result.rows[0]!;
    expect(linked.customer_uuid_name).toBe("Rossi SRL (C-100)");

    // single read carries the same truth
    const get = oc("linked/composite-template-rendered-get") as { result: Record<string, unknown> };
    expect(get.result.customer_uuid_name).toBe("Rossi SRL (C-100)");

    // null ref → null name, never a phantom string
    const nullRef = oc("null-ref/name-null-propagates") as { result: { rows: Record<string, unknown>[] } };
    expect(nullRef.result.rows[0]!.customer_uuid_name).toBeNull();

    // orphan ref → the raw uuid text as fallback, never a wrong name
    const orphan = oc("orphan-ref/fallback-raw-uuid-text") as { result: { rows: Record<string, unknown>[] } };
    const orow = orphan.result.rows[0]!;
    expect(orow.customer_uuid_name).toBe(orow.customer_uuid);

    // unregistered target → the join never happens: no _name key at all
    const ghost = oc("unregistered-target/no-join-no-name") as { result: { rows: Record<string, unknown>[] } };
    const grow = ghost.result.rows[0]!;
    expect("ghost_uuid_name" in grow, "unregistered target must never produce a display key").toBe(false);
    expect("ghost_uuid" in grow).toBe(true);

    // two refs on the same row resolve independently
    const multi = oc("multi-ref/two-targets-same-row") as { result: { rows: Record<string, unknown>[] } };
    const mrow = multi.result.rows[0]!;
    expect(mrow.customer_uuid_name).toBe("Rossi SRL (C-100)");
    expect(typeof mrow.carrier_uuid_name).toBe("string");
  });

  test("volatile content is positionally masked — no raw uuidv7 bytes in frozen outcomes", () => {
    const v = vectors();
    const text = JSON.stringify(v.cases)
      .replaceAll("00000000-0000-7000-8000-0000000000aa", "<a>")
      .replaceAll("00000000-0000-7000-8000-0000000000bb", "<b>")
      .replaceAll("00000000-0000-7000-8000-0000000000cc", "<c>");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  test("ts reference measured green on the full surface — 7/7", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/ref-display-joins.json", "utf8"));
    expect(report.totals).toEqual({ pass: 7, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/ref-display-joins.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(7);
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "ref-display-joins");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(7);
    expect(row.totals).toEqual({ pass: 7, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W82_IDS) expect(names, `${id} must be public`).toContain(`ref-display-joins/${id}`);
  });
});
