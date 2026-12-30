/**
 * route api_key auth contract — END-USER specification (W12).
 *
 * The end user is the microservice developer who declares an auth:"api_key"
 * route for machine-to-machine traffic, and the S2S consumer whose key is
 * verified: missing/malformed credentials are rejected with the exact
 * taxonomy, inactive/expired keys are denied distinctly, valid keys resolve
 * into the apikey-shaped user enforced through the same RBAC chain, system
 * keys bypass. Never the mechanism, never assumptions.
 *
 * Scope honesty: W12a measures the TS oracle; python-port assertions land
 * with W12b. The api_key resolution shares the SAME chain step as user auth
 * (resolution → session → RBAC before the body parse) — the integration is
 * measured through real HTTP, the port is fixture-injected (the NATS/Redis
 * transport behind it is a different lane, never measured here).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/route-apikey-auth/vectors.json";
const TS_TESTEE = "harness/testees/ts/route-apikey-auth-testee.ts";
const TS_REPORT = "harness/out/report-route-apikey-auth-ts.json";

describe("route api_key auth contract — machine credentials enforced on routes, measured (W12a)", () => {
  test("the golden corpus exists with the verification cases", () => {
    expect(existsSync(GOLDEN), "golden/route-apikey-auth/vectors.json missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/apikey-format-user-resolved",
      "happy/bearer-pbk-format-equivalent",
      "deny/bearer-non-pbk-missing",
      "deny/missing-authorization-header",
      "deny/unknown-key-invalid",
      "deny/inactive-key",
      "deny/expired-key",
      "happy/system-key-rbac-bypass",
      "deny/valid-key-insufficient-permissions",
      "deny/port-missing-500",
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

  test("the taxonomy is exact — each denial carries its distinct internal_code", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const byId = (id: string) => v.cases.find((x: { id: string }) => x.id === id);
    expect(byId("deny/missing-authorization-header").outcome.status).toBe(401);
    expect(byId("deny/missing-authorization-header").outcome.body.internal_code).toBe("AUTH_API_KEY_MISSING");
    expect(byId("deny/bearer-non-pbk-missing").outcome.body.internal_code).toBe("AUTH_API_KEY_MISSING");
    expect(byId("deny/unknown-key-invalid").outcome.body.internal_code).toBe("AUTH_API_KEY_INVALID");
    expect(byId("deny/inactive-key").outcome.body.internal_code).toBe("AUTH_API_KEY_INACTIVE");
    expect(byId("deny/expired-key").outcome.body.internal_code).toBe("AUTH_API_KEY_EXPIRED");
  });

  test("the resolved user shape is contract — machine: id prefix and key permissions", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "happy/apikey-format-user-resolved");
    expect(c.outcome.status).toBe(200);
    expect(String(c.outcome.body.user.id)).toMatch(/^machine:/);
    expect(c.outcome.body.user.isSystem).toBe(false);
    const sys = v.cases.find((x: { id: string }) => x.id === "happy/system-key-rbac-bypass");
    expect(sys.outcome.status).toBe(200);
    expect(sys.outcome.body.user.isSystem).toBe(true);
  });

  test("the matrix wires the surface — honest blank python cell until W12b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-apikey-auth"));
    expect(row, "matrix row for route-apikey-auth missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W12b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/route-apikey-auth-testee.py";
const PY_REPORT = "harness/out/report-route-apikey-auth-py.json";

describe("route api_key auth python port — measured, never assumed (W12b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-apikey-auth"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
