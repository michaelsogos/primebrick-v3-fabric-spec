/**
 * route SSE streaming contract — END-USER specification (W14).
 *
 * The end user is the microservice developer who declares a streaming:"sse"
 * route, and the EventSource client consuming the stream: events arrive in
 * the exact W3C wire format with ext-json bigint-safe data, the response
 * carries the exact SSE header set, a custom header written before the
 * first event is honored (lazy writer), sends after close are no-ops, and
 * the router never appends its json envelope to a stream. Never the
 * mechanism, never assumptions.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/route-sse-stream/vectors.json";
const TS_TESTEE = "harness/testees/ts/route-sse-stream-testee.ts";
const TS_REPORT = "harness/out/report-route-sse-stream-ts.json";

describe("route SSE streaming contract — the wire format consumed by EventSource, measured (W14a)", () => {
  test("the golden corpus exists with the streaming cases", () => {
    expect(existsSync(GOLDEN), "golden/route-sse-stream/vectors.json missing — extraction never ran").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "happy/events-wire-format",
      "happy/comment-wire-format",
      "happy/data-bigint-extjson",
      "happy/lazy-custom-header",
      "happy/close-noop-semantics",
      "shape/sse-headers-exact",
      "shape/no-json-envelope",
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

  test("the event wire format is exact — id/event/data lines, blank-line framed", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "happy/events-wire-format");
    expect(c.outcome.body_text).toBe(
      'id: snapshot:1\nevent: snapshot\ndata: {"services":[]}\n\n' +
        'event: service.heartbeat\ndata: {"name":"crm"}\n\n',
    );
  });

  test("the SSE header set is exact — no proxy buffering, no transform, nosniff", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "shape/sse-headers-exact");
    const h = c.outcome.headers;
    expect(h["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(h["cache-control"]).toBe("no-cache, no-transform");
    expect(h["x-accel-buffering"]).toBe("no");
    expect(h["x-content-type-options"]).toBe("nosniff");
  });

  test("the matrix wires the surface — honest blank python cell until W14b measures", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-sse-stream"));
    expect(row, "matrix row for route-sse-stream missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
  });
});
// ── W14b — the python port measured against the same oracle ───────────────
const PY_TESTEE = "harness/testees/py/route-sse-stream-testee.py";
const PY_REPORT = "harness/out/report-route-sse-stream-py.json";

describe("route SSE streaming python port — measured, never assumed (W14b)", () => {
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
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| route-sse-stream"));
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
