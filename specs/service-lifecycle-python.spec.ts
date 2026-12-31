/**
 * service-lifecycle-python — the END-USER result of WP3 slices W6b+W6c: the
 * python microservice boot emits the SAME lifecycle contract as the TS
 * reference — register request-reply with retry-until-ack, heartbeat
 * immediate-first, unregister fire-and-forget — measured against the
 * golden vectors on the dedicated fixture broker, never assumed.
 *
 * R.50 inverts the W6c beacon case by user ratification: the beacon is
 * extinct as a mechanism — a sealed service.gateway_online frame must be
 * IGNORED, and convergence is rendezvous-by-repetition alone (R.48).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const PY_MODULE = "../primebrick-v3-sdk-py/src/primebrick_sdk/service_registrar.py";
const PY_TESTEE = "harness/testees/py/service-lifecycle-testee.py";
const REPORT = "harness/out/compliance/service-lifecycle.py.json";
const GOLDEN = "golden/service-lifecycle/vectors.json";
const MATRIX = "compliance/matrix.json";

describe("service lifecycle python port — measured conformance (W6c)", () => {
  test("the python service registrar module exists in sdk-py", () => {
    expect(existsSync(PY_MODULE), "service_registrar.py missing — implement the port").toBe(true);
  });

  test("the lifecycle contract includes the inverted beacon case — gateway_online is ignored, convergence is repetition-only", () => {
    // R.50 end-user result: the beacon is extinct as a mechanism. A sealed
    // gateway_online frame on the bus (legacy gateway, mixed fleet) must
    // produce ZERO re-registration — bricks converge by the 30s repetition
    // alone. The contract is inverted by user ratification, never by drift.
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const c = v.cases.find((x: { id: string }) => x.id === "gateway-online/beacon-ignored");
    expect(c, "gateway-online/beacon-ignored missing from the frozen golden contract").toBeTruthy();
    expect(c.outcome.beacon_ignored, "the beacon must be ignored — repetition is the only convergence").toBe(true);
    expect(c.outcome.frames.length, "zero service.register frames captured after the beacon").toBe(0);
  });

  test("the python oracle passes the inverted beacon case on the fixture broker", () => {
    expect(existsSync(REPORT), "run the harness against the python testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    const c = r.cases.find((x: { id: string }) => x.id === "gateway-online/beacon-ignored");
    expect(c, "gateway-online case missing from the python report").toBeTruthy();
    expect(c.verdict).toBe("pass");
  });

  test("the python oracle converges by repetition without any beacon — the R.48 rendezvous contract", () => {
    expect(existsSync(REPORT), "run the harness against the python testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    const c = r.cases.find((x: { id: string }) => x.id === "periodic-reregister/converges-without-beacon");
    expect(c, "periodic-reregister case missing from the python report").toBeTruthy();
    expect(c.verdict, "python periodic re-registration must converge exactly like the reference").toBe("pass");
  });

  test("the python testee exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("the python oracle is measured green on the fixture broker — every golden case", () => {
    expect(existsSync(REPORT), "run the harness against the python testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("service-lifecycle remains the twelfth matrix surface with every case measured positive in both languages", () => {
    expect(existsSync(MATRIX)).toBe(true);
    const m = JSON.parse(readFileSync(MATRIX, "utf8"));
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const surface = m.surfaces.find((x: { surface: string }) => x.surface === "service-lifecycle");
    expect(surface, "service-lifecycle missing from the compliance matrix").toBeTruthy();
    expect(surface.totals.fail).toBe(0);
    expect(surface.totals_py.fail).toBe(0);
    expect(surface.cases.length).toBe(v.cases.length);
    for (const c of surface.cases) {
      expect(c.ts, `${c.name} ts must be measured conformant`).toBe(true);
      expect(c.py, `${c.name} py must be measured conformant`).toBe(true);
    }
  });

  test("python DX tests exist for the pure edges (retry, payload shape, licensing conditional)", () => {
    expect(existsSync("../primebrick-v3-sdk-py/tests/test_service_registrar_dx.py")).toBe(true);
  });
});
