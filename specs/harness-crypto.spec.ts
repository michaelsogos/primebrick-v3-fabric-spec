/**
 * harness-crypto.spec.ts — crypto conformance END-USER contract (M2.1).
 * End user: the implementer of a crypto port (any language) who runs the
 * harness against the fabric-crypto golden and reads the verdict report to
 * learn whether key derivation, envelope sealing and opening conform.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/crypto-testee.ts";
const CORRUPTED_TESTEE = "harness/testees/corrupted/crypto-testee-corrupted.ts";
const OUT_TS = "harness/out/report-crypto-ts.json";
const OUT_CORRUPT = "harness/out/report-crypto-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/crypto/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 60_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every crypto case carries complete inputs", () => {
  const golden = JSON.parse(readFileSync("golden/crypto/vectors.json", "utf8"));
  test("seal vectors declare generation as an explicit input", () => {
    for (const v of golden.seal_fixed_iv) {
      expect(typeof v.generation, `${v.id} missing generation input`).toBe("number");
    }
  });
  test("every neg case carries the exact wire input and the resolution keys", () => {
    for (const v of golden.neg) {
      expect(typeof v.wire, `${v.id} missing wire input`).toBe("string");
      expect(typeof v.keys, `${v.id} missing keys input`).toBe("object");
    }
  });
});

describe("reference TS testee — calibration on the crypto surface", () => {
  test("runner exits 0 and all 16 cases pass (derive 3 + seal 5 + open-roundtrip 5 + neg 3)", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("fabric-crypto");
    expect(report.totals.pass).toBe(16);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the hard cases are exercised and pass", () => {
    const report = readReport(OUT_TS);
    const ids = report.cases.map((c) => c.id);
    for (const id of [
      "derive/gen-100-same-partb", "seal/bigint-payload", "seal/unicode",
      "open/seal-bigint-payload", "neg/tampered-ciphertext", "neg/unknown-generation", "neg/wrong-key",
    ]) {
      expect(ids).toContain(id);
      expect(report.cases.find((c) => c.id === id)!.verdict).toBe("pass");
    }
  });
});

describe("negative-proof — a corrupted crypto implementation is condemned with evidence", () => {
  test("corrupted testee (sha256 instead of HMAC derivation) fails derive cases visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    const deriveFails = report.cases.filter((c) => c.id.startsWith("derive/") && c.verdict === "fail");
    expect(deriveFails.length).toBeGreaterThan(0);
    // the corruption is honest evidence: wrong key bytes, not a crash
    expect(deriveFails[0].detail ?? "").toMatch(/key mismatch|expected/i);
  });
});
