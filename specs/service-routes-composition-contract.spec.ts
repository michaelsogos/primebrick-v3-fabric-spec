/** service-routes-composition contract — END-USER specification (W17).
 * The API consumer receives real meta/custom-op/RPC/openapi responses; the
 * service developer receives construction-time rejection of unreachable or
 * divergent composition. Measured on real HTTP, never inferred. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/service-routes-composition/vectors.json";
const TS_REPORT = "harness/out/compliance/service-routes-composition.json";
const PY_REPORT = "harness/out/compliance/service-routes-composition.py.json";

function golden() { return JSON.parse(readFileSync(GOLDEN, "utf8")); }
function report(path: string) { return JSON.parse(readFileSync(path, "utf8")); }

describe("service-routes composition — one declaration serves routes and OpenAPI (W17)", () => {
  test("the golden corpus carries the six contractual cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = golden().cases.map((c: { id: string }) => c.id);
    for (const id of [
      "happy/composed-service-end-user-surface",
      "happy/cta-authored-override-merge",
      "construction/entity-op-unknown-entity-throws",
      "construction/duplicate-custom-op-throws",
      "construction/cta-without-backing-route-throws",
      "construction/invalid-cta-chrome-throws",
    ]) expect(ids).toContain(id);
  });

  test("the typescript oracle is measured green", () => {
    const r = report(TS_REPORT);
    expect(r.totals).toEqual({ pass: 6, fail: 0 });
    for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
  });

  // Oracle semantics derive from registry/expectations.json — designed-red
  // means a ratified pending wave: measured, census-complete, still
  // condemning — all-green fails this oracle until the expectation flips.
  const pyVerdict: string = (JSON.parse(readFileSync("registry/expectations.json", "utf8")) as {
    languages: { py: { surfaces: Record<string, { verdict: string }> } };
  }).languages.py.surfaces["service-routes-composition"].verdict;

  test("the python port is measured per declared expectation", () => {
    const r = report(PY_REPORT);
    if (pyVerdict === "designed-red") {
      expect(r.totals.pass + r.totals.fail, "the measurement covers the full canonical census").toBe(6);
      expect(
        r.totals.fail,
        "designed-red must still condemn (fail >= 1) — if the conformance wave landed, flip registry/expectations.json",
      ).toBeGreaterThanOrEqual(1);
    } else {
      expect(r.totals).toEqual({ pass: 6, fail: 0 });
      for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
    }
  });

  test("the served meta carries the synthesized row CTA and custom endpoint", () => {
    const c = golden().cases.find((x: { id: string }) => x.id === "happy/composed-service-end-user-surface");
    const meta = c.outcome.responses[0].body;
    expect(meta.table.row_custom_actions[0]).toMatchObject({ action_name: "review", icon: "exec-start", color: "success", row_key: "uuid" });
    expect(meta.actions.find((a: { op: string }) => a.op === "review").endpoint.path).toBe("/api/v1/actions/fixture-items/:uuid/review");
  });

  test("the served OpenAPI is a real derived document — entity, RPC and custom op paths coexist", () => {
    const c = golden().cases.find((x: { id: string }) => x.id === "happy/composed-service-end-user-surface");
    const spec = c.outcome.responses[3].body;
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/entities/fixture_item/meta"].get.operationId).toBe("get_fixture_items_meta");
    expect(spec.paths["/api/v1/actions/fixture-items/{uuid}/review"].post.operationId).toBe("create_actions_fixture_items_uuid_review");
    expect(spec.paths["/api/v1/actions/fixture-ping/{code}"].get.security).toEqual([]);
  });

  test("construction failures are exact boot errors, not runtime surprises", () => {
    for (const c of golden().cases.filter((x: { id: string }) => x.id.startsWith("construction/"))) {
      expect(c.outcome.kind).toBe("construction-error");
      expect(c.outcome.message.length).toBeGreaterThan(20);
    }
  });

  test("the matrix wires the surface for both languages", () => {
    const row = readFileSync("compliance/matrix.md", "utf8").split("\n").find((l) => l.startsWith("| service-routes-composition"));
    expect(row).toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2], "ts cell green — the reference is always conformant").toBe("+");
    expect(cells[3], "py cell coheres with the declared expectation").toBe(pyVerdict === "designed-red" ? "-" : "+");
  });
});
