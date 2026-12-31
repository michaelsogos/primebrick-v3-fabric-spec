/**
 * config-resolution-contract — the END-USER result of WP3 slice W7a.
 * A booting microservice reads its module configuration once from its
 * config_entries table (cached, fail-closed vocabulary), discovers BE-owned
 * shared configuration through the governed `config.get` correlation —
 * degrading to empty config, never crashing, when the BE is absent or
 * slow — and reacts to `config.changed` broadcasts. This behavior is what
 * makes a service configurable by the platform (nats_url, service_base_url,
 * redis/telemetry distribution, hot-reload without restarts) and has never
 * been measured: the only way to pin it is the REAL ConfigLoader /
 * fetchSharedConfig / subscribeConfigChanged units — the loader on an
 * in-memory port, the NATS units against the live fixture broker with the
 * REAL subscribeSharedConfig responder playing the BE role.
 *
 * Scope honesty: W7a measured the TS oracle; W7b adds the python port
 * assertions below, per the W6a/W6b precedent. Boot-level orchestration (retry-until-keys,
 * hot-reload application order) is pilot-level wiring proven in WP4 —
 * this surface measures the exported units, never a boot simulation.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/config-resolution/vectors.json";
const TS_TESTEE = "harness/testees/ts/config-resolution-testee.ts";
const REPORT = "harness/out/compliance/config-resolution.json";

describe("config resolution behavioral contract — extraction and measured oracle (W7a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/config-resolution/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("config-resolution");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(9);
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "loader/get-hit-null-and-missing",
      "loader/get-before-load-throws",
      "loader/require-missing-null-empty",
      "loader/typed-converters",
      "loader/invalidate-reload-sees-new-values",
      "shared-config/happy-path-wire-and-shape",
      "shared-config/no-responder-degrades-to-empty",
      "shared-config/timeout-degrades-to-empty",
      "config-changed/broadcast-payload-shape",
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

  test("the oracle is measured green — real units, real NATS, BE role played by the real responder", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the loader contract is exercised — cache semantics, fail-closed vocabulary, null preservation", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const hit = v.cases.find((c: { id: string }) => c.id === "loader/get-hit-null-and-missing");
    expect(hit.outcome.get_present).toBeTruthy();
    expect(hit.outcome.get_null_valued).toBe(null);
    expect(hit.outcome.get_absent).toBe(null);
    const pre = v.cases.find((c: { id: string }) => c.id === "loader/get-before-load-throws");
    expect(pre.outcome.error).toContain("load() must be called before get()");
    const req = v.cases.find((c: { id: string }) => c.id === "loader/require-missing-null-empty");
    expect(req.outcome.require_missing_error).toContain("Missing required config key");
    expect(req.outcome.require_null_error).toContain("Missing required config key");
    expect(req.outcome.require_empty_error).toContain("Missing required config key");
    const inv = v.cases.find((c: { id: string }) => c.id === "loader/invalidate-reload-sees-new-values");
    expect(inv.outcome.stale_before_invalidate).toBeTruthy();
    expect(inv.outcome.fresh_after_reload).toBeTruthy();
    expect(inv.outcome.stale_before_invalidate).not.toBe(inv.outcome.fresh_after_reload);
  });

  test("the shared-config contract is exercised — wire request shape, full payload round-trip, degradation never throws", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const happy = v.cases.find((c: { id: string }) => c.id === "shared-config/happy-path-wire-and-shape");
    expect(happy.outcome.request_frames[0].subject).toBe("config.get");
    expect(happy.outcome.request_frames[0].payload).toEqual({});
    expect(happy.outcome.fetched.redis_url).toBeTruthy();
    expect(happy.outcome.fetched.telemetry).toBeTruthy();
    // Tri-state fetch (security-lane config-plane evolution, absorbed
    // 2026-12-31): degradation yields null — "no answer ever arrived" — a
    // state distinct from `{}` ("the BE answered with empty config"). The
    // consumer must distinguish silence from emptiness; the case ids carry
    // the historical name, the truth is the tri-state.
    const noResp = v.cases.find((c: { id: string }) => c.id === "shared-config/no-responder-degrades-to-empty");
    expect(noResp.outcome.fetched, "no responder — null, the tri-state silence, never a fake empty answer").toBe(null);
    expect(noResp.outcome.threw, "degradation must never throw").toBe(false);
    const timeout = v.cases.find((c: { id: string }) => c.id === "shared-config/timeout-degrades-to-empty");
    expect(timeout.outcome.fetched, "timeout — same tri-state silence").toBe(null);
    expect(timeout.outcome.threw).toBe(false);
  });

  test("the config-changed contract is exercised — broadcast payload decoded verbatim", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const cc = v.cases.find((c: { id: string }) => c.id === "config-changed/broadcast-payload-shape");
    expect(cc.outcome.received, "handler must have fired").toBe(true);
    expect(Array.isArray(cc.outcome.payload.keys)).toBe(true);
    expect(cc.outcome.payload.keys.length).toBeGreaterThan(0);
  });
});

// ── W7b — the python port measured against the same oracle ────────────────
const PY_TESTEE = "harness/testees/py/config-resolution-testee.py";
const PY_REPORT = "harness/out/compliance/config-resolution.py.json";

describe("config resolution python port — measured, never assumed (W7b)", () => {
  test("the python testee exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  // Oracle semantics derive from registry/expectations.json — designed-red
  // means a ratified pending wave: measured, census-complete, still
  // condemning — all-green fails this oracle until the expectation flips.
  const pyVerdict: string = (JSON.parse(readFileSync("registry/expectations.json", "utf8")) as {
    languages: { py: { surfaces: Record<string, { verdict: string }> } };
  }).languages.py.surfaces["config-resolution"].verdict;

  test("the python oracle is measured per declared expectation", () => {
    expect(existsSync(PY_REPORT), "run the harness against the python testee").toBe(true);
    const r = JSON.parse(readFileSync(PY_REPORT, "utf8"));
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    if (pyVerdict === "designed-red") {
      expect(r.totals.pass + r.totals.fail, "the measurement covers the full canonical census").toBe(v.cases.length);
      expect(
        r.totals.fail,
        "designed-red must still condemn (fail >= 1) — if the conformance wave landed, flip registry/expectations.json",
      ).toBeGreaterThanOrEqual(1);
    } else {
      expect(r.totals.fail).toBe(0);
      expect(r.totals.pass).toBe(v.cases.length);
      for (const c of r.cases) expect(c.verdict, `python case ${c.id} failed: ${c.detail ?? ""}`).toBe("pass");
    }
  });

  test("the surface is wired into the machine-generated matrix for both languages", () => {
    const matrix = readFileSync("compliance/matrix.md", "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| config-resolution"));
    expect(row, "matrix row for config-resolution missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2], "ts cell green — the reference is always conformant").toBe("+");
    expect(cells[3], "py cell coheres with the declared expectation").toBe(pyVerdict === "designed-red" ? "-" : "+");
  });
});
