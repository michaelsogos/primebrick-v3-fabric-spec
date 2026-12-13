/**
 * service-lifecycle-python — the END-USER result of WP3-slice W6b: the
 * python microservice boot emits the SAME lifecycle contract as the TS
 * reference — register request-reply with retry-until-ack, heartbeat
 * immediate-first, unregister fire-and-forget — measured against the
 * golden vectors on the dedicated fixture broker, never assumed.
 *
 * RED-first: the python module, testee and matrix wiring do not exist yet.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const PY_MODULE = "../primebrick-v3-sdk-py/src/primebrick_sdk/service_registrar.py";
const PY_TESTEE = "harness/testees/py/service-lifecycle-testee.py";
const REPORT = "harness/out/report-service-lifecycle-py.json";
const GOLDEN = "golden/service-lifecycle/vectors.json";
const MATRIX = "compliance/matrix.json";

describe("service lifecycle python port — measured conformance (W6b)", () => {
  test("the python service registrar module exists in sdk-py", () => {
    expect(existsSync(PY_MODULE), "service_registrar.py missing — implement the port").toBe(true);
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

  test("service-lifecycle is the twelfth matrix surface with every case measured positive in both languages", () => {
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
