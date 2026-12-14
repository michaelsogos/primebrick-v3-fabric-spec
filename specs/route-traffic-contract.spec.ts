/**
 * route traffic enforcement contract — END-USER specification (W15).
 *
 * The end user is the microservice developer who declares traffic keying on
 * an auth-public route, and the client operator who receives 429s: denied
 * requests get the exact RFC-7807 shape with Retry-After, extraction sees
 * the parsed body (json or form) while the body still reaches the handler,
 * extractor failure degrades to ip-only silently, the port failing never
 * denies anyone (fail-open), trusted-proxy XFF composes the ip key, success
 * rewards reset the user bucket unless suppressed, non-auth-public classes
 * never consume, and invalid declarations fail fast at construction.
 * Never the mechanism, never assumptions.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/route-traffic-enforcement/vectors.json";
const TS_TESTEE = "harness/testees/ts/route-traffic-enforcement-testee.ts";
const TS_REPORT = "harness/out/report-route-traffic-enforcement-ts.json";

describe("route traffic enforcement contract — rate limiting measured end to end (W15a)", () => {
  test("the golden corpus exists with the traffic cases", () => {
    expect(existsSync(GOLDEN), "golden missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/allowed-proceeds",
      "denial/429-exact-shape",
      "failopen/port-throws",
      "extraction/user-key-from-json-body",
      "extraction/form-body-visibility",
      "extraction/extractor-throws-ip-only",
      "extraction/body-still-reaches-handler",
      "ipkey/trusted-proxy-composite-key",
      "ipkey/xff-ignored-untrusted",
      "ipkey/xff-ignored-proxy-off",
      "reward/success-reward-fires",
      "reward/suppressed-success-reward-false",
      "class/authed-never-consumes",
      "construction/body-capable-needs-keying-throws",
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

  test("the 429 denial shape is exact — Retry-After, detail, internal_code, severity", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "denial/429-exact-shape");
    const resp = c.outcome.responses[0];
    expect(resp.status).toBe(429);
    expect(resp.headers["retry-after"]).toBe("42");
    expect(resp.body.detail).toBe("Rate limit exceeded");
    expect(resp.body.internal_code).toBe("rate_limited");
    expect(resp.body.severity).toBe("MEDIUM");
  });

  test("fail-open is contractual — a throwing port never denies the request", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "failopen/port-throws");
    expect(c.outcome.responses[0].status).toBe(200);
  });

  test("the success reward is observable end-to-end — second request allowed only when reward fired", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const fired = v.cases.find((x: { id: string }) => x.id === "reward/success-reward-fires");
    expect(fired.outcome.responses[1].status).toBe(200);
    const suppressed = v.cases.find((x: { id: string }) => x.id === "reward/suppressed-success-reward-false");
    expect(suppressed.outcome.responses[1].status).toBe(429);
  });

  test("the matrix wires the surface — honest blank python cell until W15b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-traffic-enforcement"));
    expect(row, "matrix row for route-traffic-enforcement missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});
// ── W15b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/route-traffic-enforcement-testee.py";
const PY_REPORT = "harness/out/report-route-traffic-enforcement-py.json";

describe("route traffic enforcement python port — measured, never assumed (W15b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-traffic-enforcement"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
