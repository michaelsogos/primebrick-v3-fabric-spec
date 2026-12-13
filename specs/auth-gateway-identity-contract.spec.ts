/**
 * auth-gateway-identity-contract — the END-USER result of WP3 slice W8a.
 * Every microservice request carries the user identity the BE resolved and
 * serialized into headers; the microservice deserializes it back into an
 * AuthUser with zero DB access. That header wire format — exact names, join
 * separators, presence/absence rules, boolean encoding — IS the polyglot
 * contract: a Python service must reconstruct bit-identically what the
 * TypeScript BE serialized. Around it: the auth-config cache unit semantics
 * (boot step 4, exact fail-closed vocabulary) and the gateway-resolved
 * verification taxonomy (an absent identity is a 401 authentication
 * failure, never a confused-deputy empty user flowing downstream).
 *
 * Anti-spoofing honesty: verifyAuthGatewayResolved verifies NO shared
 * secret — provenance is proof-of-possession at the transport edge, which
 * is a different surface. This contract measures what the units DO, never
 * what the architecture wishes they did.
 *
 * Scope honesty: W8a measured the TS oracle; W8b adds the python port
 * assertions below, per the W6/W7 precedent. OIDC standalone verification, RBAC
 * enforcement, api-key verification and http-signing are separate auth
 * slices, each with its own TIC — never this surface.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/auth-gateway-identity/vectors.json";
const TS_TESTEE = "harness/testees/ts/auth-gateway-identity-testee.ts";
const REPORT = "harness/out/report-auth-gateway-identity-ts.json";

describe("auth gateway-identity behavioral contract — extraction and measured oracle (W8a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/auth-gateway-identity/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("auth-gateway-identity");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(9);
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "cache/load-before-init-throws",
      "cache/get-before-load-throws",
      "cache/load-invalidate-reload",
      "serialize/full-user-exact-headers",
      "serialize/minimal-user-optional-fields-absent",
      "deserialize/full-headers-exact-user",
      "deserialize/missing-headers-empty-user",
      "verify/resolved-user-pass-through",
      "verify/missing-identity-user-context-missing",
    ]) {
      expect(ids, `missing case ${required}`).toContain(required);
    }
    for (const c of v.cases) {
      expect(typeof c.input?.op_kind, `case ${c.id} missing op kind`).toBe("string");
    }
  });

  test("the typescript reference testee exists", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("the oracle is measured green — real units, fixture inputs, wire-truth headers", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the serializer wire format is exercised — exact header names, join separators, boolean encoding", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const full = v.cases.find((c: { id: string }) => c.id === "serialize/full-user-exact-headers");
    const headers = full.outcome.headers;
    // the default header names are contract — a python service reads THESE
    expect(headers["x-user-id"]).toBeTruthy();
    expect(headers["x-user-idp-code"]).toBeTruthy();
    expect(typeof headers["x-user-roles"]).toBe("string");
    expect(typeof headers["x-user-permissions"]).toBe("string");
    // booleans ride the wire as the exact strings "true"/"false"
    expect(["true", "false"]).toContain(headers["x-user-is-admin"]);
    expect(["true", "false"]).toContain(headers["x-user-is-system"]);
    const minimal = v.cases.find((c: { id: string }) => c.id === "serialize/minimal-user-optional-fields-absent");
    // absent optional fields produce NO header — never an empty-string header
    expect(minimal.outcome.headers["x-user-email"]).toBeUndefined();
    expect(minimal.outcome.headers["x-user-locale"]).toBeUndefined();
  });

  test("the fail-closed vocabulary is pinned exactly — cache errors and verification taxonomy", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const preInit = v.cases.find((c: { id: string }) => c.id === "cache/load-before-init-throws");
    expect(preInit.outcome.error).toBe("AuthConfigPort not initialized. Call initAuthConfig() first.");
    const preLoad = v.cases.find((c: { id: string }) => c.id === "cache/get-before-load-throws");
    expect(preLoad.outcome.error).toBe("Auth configuration is not loaded. Call loadAuthConfig() at startup.");
    const missing = v.cases.find((c: { id: string }) => c.id === "verify/missing-identity-user-context-missing");
    expect(missing.outcome.error_code).toBe("AUTH_USER_CONTEXT_MISSING");
    expect(missing.outcome.error).toContain("user context is required");
  });

  test("the matrix wires the surface for the typescript column", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| auth-gateway-identity"));
    expect(row, "matrix row for auth-gateway-identity missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W8b — the python port measured against the same oracle ────────────────
const PY_TESTEE = "harness/testees/py/auth-gateway-identity-testee.py";
const PY_REPORT = "harness/out/report-auth-gateway-identity-py.json";

describe("auth gateway-identity python port — measured, never assumed (W8b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| auth-gateway-identity"));
    expect(row, "matrix row for auth-gateway-identity missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
