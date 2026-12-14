/**
 * rpc-route-dispatch contract — END-USER specification (W10).
 *
 * The end user is the microservice developer who declares a governed RPC
 * route and the API consumer who calls it: the route is matched by
 * method+path with `:param` extraction, the body is decoded and validated,
 * the answer is the exact success envelope — and every failure is the exact
 * RFC-7807 taxonomy. This spec encodes those results as measurable facts:
 * the contract cases exist in the golden, the reference oracle is measured
 * green against them, and the compliance matrix wires the surface. Never
 * the mechanism, never assumptions.
 *
 * Scope honesty: W10a measures the TS oracle; the python-port assertions
 * land with W10b per the W6/W7/W8/W9 precedent. The auth-chain behaviors
 * (user/api_key kinds, RBAC, MFA, SSE, traffic enforcement) are separate
 * slices — this surface is the mechanical dispatch contract measured on
 * auth:"public" routes plus construction-time fail-fast invariants.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/rpc-route-dispatch/vectors.json";
const TS_TESTEE = "harness/testees/ts/rpc-route-dispatch-testee.ts";
const TS_REPORT = "harness/out/report-rpc-route-dispatch-ts.json";

describe("rpc-route dispatch contract — the fabric exposes governed routes, measured (W10a)", () => {
  test("the golden corpus exists with the dispatch cases", () => {
    expect(existsSync(GOLDEN), "golden/rpc-route-dispatch/vectors.json missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "match/params-extraction",
      "match/method-mismatch-405",
      "match/no-path-fallthrough",
      "success/object-envelope",
      "success/null-result-literal-null",
      "success/control-redirect",
      "success/control-response-custom",
      "validation/issues-normalization",
      "validation/plain-error",
      "error/auth-error-passthrough",
      "error/rbac-denied-exact",
      "construction/no-permissions-throws",
      "construction/mfa-non-user-throws",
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

  test("validation normalization is frozen in the golden — issues rows exact", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "validation/issues-normalization");
    expect(c, "validation normalization case missing").toBeTruthy();
    const body = c.outcome.body;
    expect(body.internal_code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(body.extra?.issues)).toBe(true);
    expect(body.extra.issues[0]).toHaveProperty("path");
    expect(body.extra.issues[0]).toHaveProperty("code");
    expect(body.extra.issues[0]).toHaveProperty("message");
  });

  test("the 405 contract is exact — method mismatch is not a 404", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "match/method-mismatch-405");
    expect(c).toBeTruthy();
    expect(c.outcome.status).toBe(405);
    expect(c.outcome.body.internal_code).toBe("METHOD_NOT_ALLOWED");
  });

  test("the matrix wires the surface — honest blank python cell until W10b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| rpc-route-dispatch"));
    expect(row, "matrix row for rpc-route-dispatch missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W10b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/rpc-route-dispatch-testee.py";
const PY_REPORT = "harness/out/report-rpc-route-dispatch-py.json";

describe("rpc-route dispatch python port — measured, never assumed (W10b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| rpc-route-dispatch"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
