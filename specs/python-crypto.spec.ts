/**
 * python-crypto.spec.ts — python fabric-crypto conformance END-USER contract (WP1.b).
 * End user: the python implementer (or auditor) who runs the harness against
 * the fabric-crypto golden vectors with the PYTHON testee and reads the
 * verdict report — the second cell of the py column in the compliance matrix.
 * Measured by the same 16 canonical cases as the typescript reference:
 * key derivation, envelope sealing byte-exact, open round-trips, and the
 * fail-closed integrity rejections that are as contractual as acceptance.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; testee: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const PY_TESTEE = "harness/testees/py/crypto-testee.py";
const OUT_PY = "harness/out/report-crypto-py.json";

function runPyHarness() {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/crypto/vectors.json", PY_TESTEE, OUT_PY],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("python crypto testee readiness — adapter exists, speaks the protocol, dependency present", () => {
  test("the python crypto testee file exists in harness/testees/py/", () => {
    expect(existsSync(PY_TESTEE)).toBe(true);
  });

  test("the cryptography package is importable in the python environment (pre-ratified dependency)", () => {
    const r = spawnSync("python", ["-c", "import cryptography; print(cryptography.__version__)"], { encoding: "utf8", timeout: 15_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 300)).toBe(0);
    expect((r.stdout ?? "").trim().length).toBeGreaterThan(0);
  });

  test("the testee answers the stdio batch protocol (handshake probe on derive)", () => {
    const probe = spawnSync(
      "python",
      [PY_TESTEE],
      {
        encoding: "utf8",
        timeout: 30_000,
        input: JSON.stringify({
          id: "probe/handshake", op: "derive",
          input: { partA: "probe-a", partB: "probe-b", generation: 1 },
        }) + "\n",
      },
    );
    expect(probe.error, String(probe.error)).toBeUndefined();
    const line = (probe.stdout ?? "").trim().split("\n")[0] ?? "";
    expect(line.length, `no protocol response on stdout — stderr: ${(probe.stderr ?? "").slice(0, 300)}`).toBeGreaterThan(0);
    const resp = JSON.parse(line);
    expect(resp.id).toBe("probe/handshake");
    expect(resp.ok).toBe(true);
    expect(typeof resp.output?.v).toBe("string");
    expect(resp.output.v.length).toBe(64); // 32 bytes hex — key_len contractual
  });
});

describe("python fabric-crypto conformance — the 16 canonical cases, measured never assumed", () => {
  test("runner completes against the python testee and writes a report", () => {
    const r = runPyHarness();
    expect(existsSync(OUT_PY), `no report written — stderr: ${(r.stderr ?? "").slice(0, 400)}`).toBe(true);
    const report = readReport(OUT_PY);
    expect(report.surface).toBe("fabric-crypto");
    expect(report.testee).toBe(PY_TESTEE);
  });

  test("every canonical case received a verdict — zero mechanism failures", () => {
    const report = readReport(OUT_PY);
    expect(report.cases.length).toBe(16);
    for (const c of report.cases) {
      expect(["pass", "fail"], `${c.id} has no verdict`).toContain(c.verdict);
      expect(c.detail ?? "", `${c.id} mechanism failure`).not.toContain("no response from testee");
    }
  });

  test("GREEN bar: 16/16 pass — the second py cell is green truthfully", () => {
    const report = readReport(OUT_PY);
    const failures = report.cases.filter((c) => c.verdict !== "pass");
    expect(
      failures.map((c) => `${c.id}: ${c.detail}`).join("\n"),
      `${failures.length} failing case(s)`,
    ).toBe("");
    expect(report.totals.pass).toBe(16);
    expect(report.totals.fail).toBe(0);
  });

  test("the contractual hard cases pass — integrity violations are fail-closed, never silent", () => {
    const report = readReport(OUT_PY);
    const verdict = (id: string) => report.cases.find((c) => c.id === id)?.verdict;
    for (const id of [
      "derive/gen-1", "derive/gen-2", "derive/gen-100-same-partb",
      "seal/bigint-payload", "seal/unicode", "seal/with-sensitive-headers",
      "open/seal-bigint-payload", "open/seal-unicode",
      "neg/tampered-ciphertext", "neg/unknown-generation", "neg/wrong-key",
    ]) {
      expect(verdict(id), `${id} must pass`).toBe("pass");
    }
  });
});
