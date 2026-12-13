/**
 * http-server-boot-contract — the END-USER result of WP3 slice W9a.
 * Every microservice boots an HTTP server whose behavior BEFORE any domain
 * route exists is platform contract: the public `/health` endpoint with its
 * exact response shape and 200/503 semantics, the internal provenance gate
 * that rejects unsigned or identity-injecting traffic with the exact
 * RFC-7807 problem shape, the 404 for unmatched routes, and the error
 * mapping for crashing handlers. The gate is the difference between a
 * service safely reachable only through the platform funnel and one that
 * accepts spoofed identity headers from anywhere — and it has never been
 * measured. The measurement is REAL HTTP: the fixture boots the actual
 * server on a loopback fixture port and captures status+body on the wire.
 *
 * Scope honesty: W9a measured the TS oracle; W9b adds the python port
 * assertions below, per the W6/W7/W8 precedent. POSITIVE signature verification
 * (a correctly signed internal request passing the gate) requires the
 * http-signing/vault/edge-verification machinery — the internal-trust
 * seam, a different slice; this surface measures the gate's negative
 * paths, which need no valid key material by construction. Route factory
 * (rpc-router/entity-router) is likewise a separate slice — the contract
 * here is the server skeleton every service boots before domain routes.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/http-server-boot/vectors.json";
const TS_TESTEE = "harness/testees/ts/http-server-boot-testee.ts";
const REPORT = "harness/out/report-http-server-boot-ts.json";

describe("http-server boot behavioral contract — extraction and measured oracle (W9a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/http-server-boot/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("http-server-boot");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(10);
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "health/no-checks-basic-200",
      "health/with-checks-ok-200",
      "health/failing-check-503-error-captured",
      "provenance/enforce-no-signature-401",
      "provenance/cleartext-xuser-injection-401",
      "provenance/verify-if-present-plain-passes",
      "provenance/invalid-signature-401",
      "provenance/exempt-path-bypass",
      "routing/no-match-404-exact-shape",
      "error/handler-crash-500",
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

  test("the oracle is measured green — real server, real HTTP on the wire", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the health contract is exercised — exact shape, 200/503 semantics, error capture", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const basic = v.cases.find((c: { id: string }) => c.id === "health/no-checks-basic-200");
    expect(basic.outcome.status).toBe(200);
    expect(basic.outcome.body.ok).toBe(true);
    expect(typeof basic.outcome.body.service).toBe("string");
    expect(basic.outcome.body.checks).toEqual({});
    const failing = v.cases.find((c: { id: string }) => c.id === "health/failing-check-503-error-captured");
    expect(failing.outcome.status).toBe(503);
    expect(failing.outcome.body.ok).toBe(false);
    // a throwing custom check is captured as data, never a crash
    const checkValues = Object.values(failing.outcome.body.checks) as { ok: boolean; error?: string }[];
    expect(checkValues.some((c) => c.ok === false && typeof c.error === "string")).toBe(true);
  });

  test("the provenance gate negative paths carry the exact RFC-7807 shape and codes", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const missing = v.cases.find((c: { id: string }) => c.id === "provenance/enforce-no-signature-401");
    expect(missing.outcome.status).toBe(401);
    expect(missing.outcome.body.internal_code).toBe("AUTH_SIGNATURE_MISSING");
    expect(missing.outcome.body.type).toBe("https://primebrick.io/errors/AUTH_SIGNATURE_MISSING");
    expect(missing.outcome.body.severity).toBe("HIGH");
    const notFound = v.cases.find((c: { id: string }) => c.id === "routing/no-match-404-exact-shape");
    expect(notFound.outcome.status).toBe(404);
    expect(notFound.outcome.body.internal_code).toBe("ROUTE_NOT_FOUND");
    expect(notFound.outcome.body.detail).toContain("No route matched");
  });

  test("the matrix wires the surface for the typescript column", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| http-server-boot"));
    expect(row, "matrix row for http-server-boot missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});

// ── W9b — the python port measured against the same oracle ────────────────
const PY_TESTEE = "harness/testees/py/http-server-boot-testee.py";
const PY_REPORT = "harness/out/report-http-server-boot-py.json";

describe("http-server boot python port — measured, never assumed (W9b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| http-server-boot"));
    expect(row, "matrix row for http-server-boot missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
