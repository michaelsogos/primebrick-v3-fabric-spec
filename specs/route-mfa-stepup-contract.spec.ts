/**
 * route MFA step-up contract — END-USER specification (W13).
 *
 * The end user is the microservice developer who protects a destructive
 * route with mfa:{action,target_resource}, and the API consumer: without a
 * valid single-use action token the route denies with the exact 403 shape
 * carrying mfa_step_up_required (the FE re-opens the step-up dialog), a
 * token issued for another user never authorizes, and a transport failure
 * of the consume port is a transient 503 — never a denial. Never the
 * mechanism, never assumptions.
 *
 * Scope honesty: the consume port is fixture-injected — single-use
 * enforcement lives in the BE (auth.mfa.consume, service lane); what is
 * measured here is the chain's exact reaction to port outcomes and its
 * ORDERING (auth → RBAC → MFA, inseparable by construction).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/route-mfa-stepup/vectors.json";
const TS_TESTEE = "harness/testees/ts/route-mfa-stepup-testee.ts";
const TS_REPORT = "harness/out/report-route-mfa-stepup-ts.json";

describe("route MFA step-up contract — action authorization enforced on routes, measured (W13a)", () => {
  test("the golden corpus exists with the enforcement cases", () => {
    expect(existsSync(GOLDEN), "golden/route-mfa-stepup/vectors.json missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/valid-token-action-authorized",
      "deny/missing-token-403-exact",
      "deny/consume-reject-code-propagated",
      "deny/user-mismatch-token",
      "deny/consume-unavailable-503",
      "chain/missing-identity-401-before-mfa",
      "chain/rbac-denied-before-mfa",
      "chain/mfa-after-rbac-pass",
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

  test("the step-up denial contract is exact — 403 shape carries the dialog payload", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "deny/missing-token-403-exact");
    expect(c.outcome.status).toBe(403);
    expect(c.outcome.body.detail).toBe("MFA step-up verification required");
    expect(c.outcome.body.internal_code).toBe("MFA_STEP_UP_REQUIRED");
    expect(c.outcome.body.extra.mfa_step_up_required).toBe(true);
    expect(c.outcome.body.extra.action).toBe("delete");
    expect(c.outcome.body.extra.target_resource).toBe("ai_foo");
  });

  test("the mismatch and unavailable contracts are exact — user binding and transient 503", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const mm = v.cases.find((x: { id: string }) => x.id === "deny/user-mismatch-token");
    expect(mm.outcome.body.internal_code).toBe("MFA_ACTION_TOKEN_MISMATCH");
    const un = v.cases.find((x: { id: string }) => x.id === "deny/consume-unavailable-503");
    expect(un.outcome.status).toBe(503);
    expect(un.outcome.body.internal_code).toBe("MFA_CONSUME_UNAVAILABLE");
    expect(String(un.outcome.body.detail)).toMatch(/^auth\.mfa\.consume unavailable: /);
  });

  test("the matrix wires the surface — honest blank python cell until W13b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-mfa-stepup"));
    expect(row, "matrix row for route-mfa-stepup missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W13b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/route-mfa-stepup-testee.py";
const PY_REPORT = "harness/out/report-route-mfa-stepup-py.json";

describe("route mfa step-up python port — measured, never assumed (W13b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-mfa-stepup"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
