/**
 * entity CRUD core contract — END-USER specification (W16a capstone part 1).
 *
 * The end user is the microservice developer who mounts an entity router,
 * and the FE client consuming it: list queries parse bracket notation into
 * the exact nested shape, create/update demand the { entity } envelope,
 * delete/restore/purge demand the version query param with exact coded
 * 400s, reasons arrive structurally validated, uuid params are validated,
 * actions without declared permissions never exist as routes, invalid
 * declarations fail at construction. Never the mechanism, never assumptions.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/entity-crud-core/vectors.json";
const TS_TESTEE = "harness/testees/ts/entity-crud-core-testee.ts";
const TS_REPORT = "harness/out/report-entity-crud-core-ts.json";

describe("entity CRUD core contract — the entity lifecycle measured end to end (W16a)", () => {
  test("the golden corpus exists with the crud cases", () => {
    expect(existsSync(GOLDEN), "golden missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/list-bracket-query-echo",
      "happy/get-single",
      "happy/create-envelope",
      "happy/update-envelope",
      "happy/delete-versioned-reasons",
      "happy/meta-assembly",
      "denial/version-required",
      "denial/reason-malformed",
      "denial/envelope-required",
      "denial/uuid-param-invalid",
      "shape/bracket-query-nested-arrays",
      "shape/permission-absent-route-missing",
      "construction/export-without-meta-throws",
      "construction/duplicate-nonclonable-throws",
    ]) {
      expect(ids, `golden case ${required} missing`).toContain(required);
    }
  });

  test("the typescript testee exists — the oracle is executable", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("the reference oracle is measured green on every case", () => {
    expect(existsSync(TS_REPORT), "run the harness against the TS testee").toBe(true);
    const r = JSON.parse(readFileSync(TS_REPORT, "utf8"));
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBe(v.cases.length);
    for (const c of r.cases) expect(c.verdict, `case ${c.id} failed: ${c.detail ?? ""}`).toBe("pass");
  });

  test("version guard — the coded 400 contract is exact", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "denial/version-required");
    const resp = c.outcome.responses[0];
    expect(resp.status).toBe(400);
    expect(resp.body.detail).toBe("Query param 'version' (int) is required for this write");
  });

  test("envelope guard — create without { entity } is the exact 400", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "denial/envelope-required");
    expect(c.outcome.responses[0].body.detail).toBe("Body must be the { entity } envelope");
  });

  test("an action without declared permissions never exists as a route", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "shape/permission-absent-route-missing");
    // Truth measured in the golden: 405, not 404 — sibling methods share the
    // path shape, so the absent GET surfaces as METHOD_NOT_ALLOWED. The
    // operation is impossible either way: never a successful response.
    expect(c.outcome.responses[0].status).toBe(405);
    expect(c.outcome.responses[0].body.internal_code).toBe("METHOD_NOT_ALLOWED");
  });

  test("the matrix wires the surface — honest blank python cell until W16b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| entity-crud-core"));
    expect(row, "matrix row for entity-crud-core missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});
// ── W16b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/entity-crud-core-testee.py";
const PY_REPORT = "harness/out/report-entity-crud-core-py.json";

describe("entity CRUD core python port — measured, never assumed (W16b)", () => {
  test("the python testee exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("the python oracle is measured green on every case", () => {
    expect(existsSync(PY_REPORT), "run the harness against the python testee").toBe(true);
    const r = JSON.parse(readFileSync(PY_REPORT, "utf8"));
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBe(v.cases.length);
    for (const c of r.cases) expect(c.verdict, `python case ${c.id} failed: ${c.detail ?? ""}`).toBe("pass");
  });

  test("the matrix wires the surface for BOTH languages — python cell measured", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| entity-crud-core"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
