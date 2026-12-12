/**
 * python-http.spec.ts — python http-crud conformance END-USER contract (WP3).
 * End user: the auditor who runs the harness against the http-crud golden
 * vectors with the PYTHON testee — the fourth py cell of the matrix.
 * Virtual serve semantics: {method,path,user,body,store} → {status,body},
 * deep-compared order-sensitively. Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface Report {
  surface: string; testee: string; totals: { pass: number; fail: number };
  cases: { id: string; verdict: string; detail?: string }[];
}

const PY_TESTEE = "harness/testees/py/http-testee.py";
const OUT_PY = "harness/out/report-http-py.json";

function runPyHarness() {
  return spawnSync("bun", ["harness/run.ts", "golden/http/vectors.json", PY_TESTEE, OUT_PY], { encoding: "utf8", timeout: 120_000 });
}
function readReport(): Report {
  return JSON.parse(readFileSync(OUT_PY, "utf8")) as Report;
}

describe("python http testee readiness", () => {
  test("the python http testee file exists", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });
  test("the testee answers the protocol on a meta probe", () => {
    const probe = spawnSync("python", [PY_TESTEE], {
      encoding: "utf8", timeout: 30_000,
      input: JSON.stringify({ id: "probe", op: "http-serve", input: { method: "GET", path: "/api/v1/entities/test_item/meta", user: "user", store: "fixture-rows" } }) + "\n",
    });
    const line = (probe.stdout ?? "").trim().split("\n")[0] ?? "";
    expect(line.length, `no response — stderr: ${(probe.stderr ?? "").slice(0, 300)}`).toBeGreaterThan(0);
    const resp = JSON.parse(line);
    expect(resp.ok).toBe(true);
    expect(resp.output?.k).toBe("http-response");
    expect(resp.output?.v?.status).toBe(200);
  });
});

describe("python http-crud conformance — the 11 canonical cases, measured never assumed", () => {
  test("runner completes and writes a report", () => {
    const r = runPyHarness();
    expect(existsSync(OUT_PY), `no report — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    expect(readReport().surface).toBe("http-crud");
  });
  test("every case received a verdict — zero mechanism failures", () => {
    const report = readReport();
    expect(report.cases.length).toBe(11);
    for (const c of report.cases) expect(["pass", "fail"]).toContain(c.verdict);
  });
  test("GREEN bar: 11/11 pass — auth, RBAC, envelopes, ordering, the full surface", () => {
    const report = readReport();
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(failures.map((c) => `${c.id}: ${(c.detail ?? "").slice(0, 150)}`).join("\n")).toBe("");
    expect(report.totals.pass).toBe(11);
  });
});
