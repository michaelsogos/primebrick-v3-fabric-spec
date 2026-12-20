/**
 * w83-iana-pair-validation.spec.ts — END-USER contract of the W8.3 wave
 * (plan arch-polyglot-python-microservices.md §13.116).
 *
 * The end user is anyone filling a form with a date-time field: the
 * instant and its timezone are ONE logical field. A write carrying only
 * one of the two is malformed — refused server-side on create and update
 * alike, before anything reaches the database. Until this wave nothing
 * censused that enforcement: not the pair atomicity, not the exact issue
 * vocabulary, not the presence-rule coherence facts.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 8 cases, extraction-generated;
 *  2. the frozen outcomes carry the probed facts — issue on the MISSING
 *     partner, incomplete_pair vocabulary, both-null coherence, the harsh
 *     update truth (stateless pair, even partial updates refuse);
 *  3. the ts reference measured green on all 8;
 *  4. python measured on the same census — frontier public;
 *  5. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/iana-pair-validation/vectors.json", "utf8"));
const W83_IDS = [
  "create/complete-pair-accepted",
  "create/instant-alone-refused-on-zone",
  "create/zone-alone-refused-on-instant",
  "create/neither-present-coherent",
  "create/both-null-coherent",
  "create/instant-with-null-zone-coherent",
  "update/instant-alone-still-refused",
  "update/complete-pair-accepted",
];

interface Outcome {
  core: { issues: { path: string; code: string; message: string }[] };
  http: { kind: string; result?: unknown; error?: string; error_code?: string | null; issues?: unknown };
}

describe("W8.3 — iana-pair-validation is a permanent censused surface", () => {
  test("the golden corpus carries the 8 validation cases — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/iana-pair-validation/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(8);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of W83_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen outcomes carry the probed pair facts", () => {
    const v = vectors();
    const byId = new Map<string, Outcome>(v.cases.map((c: { id: string; outcome: Outcome }) => [c.id, c.outcome]));
    const pairIssues = (id: string) => byId.get(id)!.core.issues.filter((i) => i.code === "incomplete_pair");

    // complete pair — zero pair issues, the envelope returns
    expect(pairIssues("create/complete-pair-accepted")).toEqual([]);
    expect(byId.get("create/complete-pair-accepted")!.http.kind).toBe("returned");

    // instant alone — the issue lands on the MISSING partner (the zone),
    // so the writer learns what to add
    const ia = pairIssues("create/instant-alone-refused-on-zone");
    expect(ia.length).toBe(1);
    expect(ia[0]!.path).toBe("starts_at_tz");
    expect(ia[0]!.message).toBe("app.common.validation.incomplete_pair");

    // zone alone — mirror image: the missing instant is named
    const za = pairIssues("create/zone-alone-refused-on-instant");
    expect(za.length).toBe(1);
    expect(za[0]!.path).toBe("starts_at");

    // coherence facts — neither, both-null, instant+null-zone: the pair
    // either travels together (presence-rule) or not at all
    expect(pairIssues("create/neither-present-coherent")).toEqual([]);
    expect(pairIssues("create/both-null-coherent")).toEqual([]);
    expect(pairIssues("create/instant-with-null-zone-coherent")).toEqual([]);

    // the harsh update truth — stateless: even a partial update carrying
    // only the instant is refused, regardless of row state
    const up = pairIssues("update/instant-alone-still-refused");
    expect(up.length).toBe(1);
    expect(up[0]!.path).toBe("starts_at_tz");
    expect(pairIssues("update/complete-pair-accepted")).toEqual([]);

    // the http envelope integration — ValidationError with the issues
    // array in extra, message naming the missing partner
    const http = byId.get("create/instant-alone-refused-on-zone")!.http;
    expect(http.kind).toBe("thrown");
    expect(http.error).toContain("Entity validation failed");
    expect(http.error).toContain("starts_at_tz");
    expect(http.error).toContain("incomplete_pair");
  });

  test("ts reference measured green on the full surface — 8/8", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/iana-pair-validation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 8, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/iana-pair-validation.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(8);
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "iana-pair-validation");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(8);
    expect(row.totals).toEqual({ pass: 8, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W83_IDS) expect(names, `${id} must be public`).toContain(`iana-pair-validation/${id}`);
  });
});
