/**
 * route-auth-rbac contract — END-USER specification (W11).
 *
 * The end user is the microservice developer who declares an auth:"user"
 * route with permissions, and the API consumer whose gateway-resolved
 * identity is enforced: unauthenticated traffic is rejected with the exact
 * taxonomy, underprivileged identities are denied with the exact 403 shape,
 * privileged identities pass with the user populated in the handler context.
 * Never the mechanism, never assumptions.
 *
 * Scope honesty: W11a measures the TS oracle; python-port assertions land
 * with W11b. The chain auth→RBAC is inseparable on user routes by
 * construction (enforcement runs after resolution, before the body parse)
 * — they are measured together. Sentinel/wildcard/bypass semantics are the
 * checkRbac contract exercised through real HTTP, not in isolation.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/route-auth-rbac/vectors.json";
const TS_TESTEE = "harness/testees/ts/route-auth-rbac-testee.ts";
const TS_REPORT = "harness/out/report-route-auth-rbac-ts.json";

describe("route auth+RBAC chain contract — identity enforced on routes, measured (W11a)", () => {
  test("the golden corpus exists with the chain cases", () => {
    expect(existsSync(GOLDEN), "golden/route-auth-rbac/vectors.json missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/granted-permission-user-populated",
      "deny/missing-permission-403-exact",
      "deny/missing-identity-401",
      "mode/all-requires-every-permission",
      "bypass/is-admin-no-permissions",
      "wildcard/prefix-covers-specific",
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

  test("the denial contract is exact — 403 shape never leaks the permission list", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "deny/missing-permission-403-exact");
    expect(c).toBeTruthy();
    expect(c.outcome.status).toBe(403);
    expect(c.outcome.body.internal_code).toBe("RBAC_PERMISSION_DENIED");
    expect(c.outcome.body.detail).toBe("Insufficient permissions");
  });

  test("the unauthenticated contract is exact — 401 with the W8 taxonomy", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "deny/missing-identity-401");
    expect(c).toBeTruthy();
    expect(c.outcome.status).toBe(401);
    expect(c.outcome.body.internal_code).toBe("AUTH_USER_CONTEXT_MISSING");
  });

  test("the matrix wires the surface — honest blank python cell until W11b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-auth-rbac"));
    expect(row, "matrix row for route-auth-rbac missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W11b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/route-auth-rbac-testee.py";
const PY_REPORT = "harness/out/report-route-auth-rbac-py.json";

describe("route auth+RBAC python port — measured, never assumed (W11b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-auth-rbac"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
