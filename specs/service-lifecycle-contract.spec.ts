/**
 * service-lifecycle-contract — the END-USER result of WP3-first-slice W6a.
 * A booting microservice emits its lifecycle on core NATS: service.register
 * as request-reply (retrying until acked), service.heartbeat fire-and-forget
 * with the first heartbeat immediate (never after a full interval),
 * service.unregister on shutdown — every frame envelope-sealed on the wire.
 * This behavior is what makes a service visible to the platform (registry,
 * health, FE module discovery) and has never been measured: the only way to
 * pin it is the REAL ServiceRegistrar against live NATS, captured by a
 * fixture playing the BE role — never intercepted inside the registrar.
 *
 * Scope honesty: W6a measures the TS oracle. The python port assertions
 * (module existence, testee, matrix wiring) are the W6b contract — this
 * spec gains them when that slice opens, per the W4a/W4b precedent.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/service-lifecycle/vectors.json";
const TS_TESTEE = "harness/testees/ts/service-lifecycle-testee.ts";
const REPORT = "harness/out/compliance/service-lifecycle.json";

describe("service lifecycle behavioral contract — extraction and measured oracle (W6a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/service-lifecycle/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("service-lifecycle");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(6);
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const required of [
      "register/minimal-config-shape",
      "register/full-config-shape",
      "register/no-licensing-absent-not-null",
      "heartbeat/payload-shape",
      "heartbeat/immediate-first",
      "unregister/payload-shape",
      "periodic-reregister/converges-without-beacon",
    ]) {
      expect(ids, `missing case ${required}`).toContain(required);
    }
    for (const c of v.cases) {
      expect(typeof c.input?.op_kind, `case ${c.id} missing op kind`).toBe("string");
      expect(Array.isArray(c.outcome?.frames), `case ${c.id} missing captured frames`).toBe(true);
    }
  });

  test("the typescript reference testee exists", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("the oracle is measured green — real registrar, real NATS, captured BE-side", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the register contract is exercised — subject, part_of, health checks, licensing presence rules", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const minimal = v.cases.find((c: { id: string }) => c.id === "register/minimal-config-shape");
    expect(minimal).toBeTruthy();
    const frame = minimal.outcome.frames[0];
    expect(frame.subject).toBe("service.register");
    expect(frame.payload.endpoints).toBeDefined();
    expect(frame.payload.part_of).toBe("spec");
    expect(typeof frame.payload.is_behind_scaler).toBe("boolean");
    expect(typeof frame.payload.http_healthy).toBe("boolean");
    expect(typeof frame.payload.nats_connected).toBe("boolean");
    const noLic = v.cases.find((c: { id: string }) => c.id === "register/no-licensing-absent-not-null");
    expect("licensing" in noLic.outcome.frames[0].payload, "licensing absent means ABSENT — never null").toBe(false);
    const full = v.cases.find((c: { id: string }) => c.id === "register/full-config-shape");
    expect(full.outcome.frames[0].payload.licensing.state).toBe("compliant");
    expect(full.outcome.frames[0].payload.checks.fixture_probe.ok).toBe(true);
  });

  test("the rendezvous-by-repetition contract is exercised — registration converges on the heartbeat cadence with zero external trigger", () => {
    // R.48 end-user result: a brick whose gateway restarts (or that missed
    // every beacon) re-registered within one heartbeat interval — the frames
    // must keep arriving with NO gateway_online beacon at all. Measured
    // BE-role: two service.register frames captured after the boot one,
    // nothing published by the fixture beyond acks.
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "periodic-reregister/converges-without-beacon");
    expect(c, "periodic-reregister case missing from the golden contract").toBeTruthy();
    expect(c.outcome.converged_without_beacon, "registration must converge without any beacon").toBe(true);
    expect(c.outcome.frames.length, "at least two re-registration frames captured").toBeGreaterThanOrEqual(2);
    for (const f of c.outcome.frames) {
      expect(f.subject).toBe("service.register");
      expect(f.payload.code).toBe("lifecycle_spec");
    }
  });

  test("the inverted beacon contract is exercised — a sealed gateway_online frame is ignored, convergence is repetition-only", () => {
    // R.50 end-user result (user-ratified beacon extinction): the platform
    // no longer carries the beacon mechanism — a sealed gateway_online
    // frame arriving on the bus (legacy gateway, mixed-fleet strangler
    // window) produces ZERO re-registration in the observing registrar.
    // Measured BE-role: fixed-window capture after the published frame.
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "gateway-online/beacon-ignored");
    expect(c, "gateway-online/beacon-ignored missing from the golden contract").toBeTruthy();
    expect(c.outcome.beacon_ignored, "the beacon must be ignored — repetition is the only convergence").toBe(true);
    expect(c.outcome.frames.length, "zero service.register frames captured after the beacon").toBe(0);
  });

  test("the heartbeat contract is exercised — immediate-first proven structurally, unregister fire-and-forget", () => {
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const imm = v.cases.find((c: { id: string }) => c.id === "heartbeat/immediate-first");
    expect(imm.outcome.arrived_before_interval, "first heartbeat must arrive before any full interval").toBe(true);
    expect(imm.outcome.frames[0].subject).toBe("service.heartbeat");
    const unreg = v.cases.find((c: { id: string }) => c.id === "unregister/payload-shape");
    expect(unreg.outcome.frames[0].subject).toBe("service.unregister");
    expect(unreg.outcome.frames[0].payload.code).toBeTruthy();
    expect(unreg.outcome.frames[0].payload.licensing ?? null, "unregisters never repeat licensing").toBe(null);
  });
});
