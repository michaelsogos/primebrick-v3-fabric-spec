/**
 * harness-fle-crypto.spec.ts — FLE crypto conformance END-USER contract (W-FLE.1).
 * End user: the implementer of a field-level-encryption port (any language)
 * who runs the harness against the fle-crypto golden and reads the verdict
 * report to learn whether envelope sealing/opening conforms — including the
 * cross-language interop proof: ciphertexts a port emits MUST be openable by
 * the reference implementation, or the port speaks a dialect, not the format.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/fle-crypto-testee.ts";
const PY_TESTEE = "harness/testees/py/fle-crypto-testee.py";
const CORRUPTED_TESTEE = "harness/testees/corrupted/fle-crypto-testee-corrupted.ts";
const OUT_TS = "harness/out/report-fle-crypto-ts.json";
const OUT_PY = "harness/out/report-fle-crypto-py.json";
const OUT_CORRUPT = "harness/out/report-fle-crypto-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/fle-crypto/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every fle-crypto case carries complete inputs", () => {
  const golden = JSON.parse(readFileSync("golden/fle-crypto/vectors.json", "utf8"));
  test("frozen open vectors are genuine reference artifacts (wire + key + expected plaintext)", () => {
    expect(golden.open_frozen.length).toBeGreaterThanOrEqual(6);
    for (const v of golden.open_frozen) {
      expect(typeof v.wire, `${v.id} missing wire`).toBe("string");
      expect(v.wire.startsWith("enc:v1:"), `${v.id} wire violates frozen grammar`).toBe(true);
      expect(typeof v.key_hex, `${v.id} missing key`).toBe("string");
      expect(typeof v.plaintext, `${v.id} missing plaintext`).toBe("string");
    }
  });
  test("the plaintext census covers the contract edge cases", () => {
    const ids = golden.open_frozen.map((v: { id: string }) => v.id);
    // the legitimate empty string (a sealable value, never null), multibyte
    // unicode, and a long payload crossing block boundaries — the cases
    // where naive ports die.
    for (const required of ["open/empty-string", "open/unicode", "open/long-payload"]) {
      expect(ids).toContain(required);
    }
  });
  test("the negative family covers the forensic bindings", () => {
    const ids = golden.neg.map((v: { id: string }) => v.id);
    for (const required of [
      "neg/tampered-ciphertext", "neg/transplanted-subject", "neg/wrong-key",
      "neg/malformed-envelope", "neg/short-payload",
    ]) {
      expect(ids).toContain(required);
    }
    for (const v of golden.neg) {
      expect(typeof v.error, `${v.id} missing expected error class`).toBe("string");
    }
  });
});

describe("reference TS testee — calibration on the fle-crypto surface", () => {
  test("runner exits 0 and all 21 cases pass (6 open_frozen + 6 seal_interop + 9 neg)", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("fle-crypto");
    expect(report.totals.pass).toBe(21);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });
});

describe("python port — conformance on the fle-crypto surface", () => {
  test("runner exits 0 and all 21 cases pass — byte-exact interop both directions", () => {
    const r = runHarness(PY_TESTEE, OUT_PY);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    const report = readReport(OUT_PY);
    expect(report.totals.pass).toBe(21);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the interop proof is genuine — reference opens python ciphertexts", () => {
    const report = readReport(OUT_PY);
    const sealCases = report.cases.filter((c) => c.id.startsWith("seal/"));
    expect(sealCases.length).toBe(6);
    for (const c of sealCases) {
      // a pass here means the REAL TS openFieldValue — the oracle inside the
      // harness — opened the python-emitted ciphertext to the exact plaintext.
      expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
    }
  });

  test("python opens the frozen reference artifacts byte-exact", () => {
    const report = readReport(OUT_PY);
    const openCases = report.cases.filter((c) => c.id.startsWith("open/"));
    expect(openCases.length).toBe(6);
    for (const c of openCases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });
});

describe("negative-proof — an AAD-less port is condemned with evidence", () => {
  test("corrupted testee (subject-AAD binding omitted) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    expect(report.totals.fail).toBeGreaterThan(0);
    // the corruption is condemned on every axis it must be:
    // 1. interop dead — the reference cannot open the corrupted seal output
    const sealFails = report.cases.filter((c) => c.id.startsWith("seal/") && c.verdict === "fail");
    expect(sealFails.length).toBeGreaterThan(0);
    expect(sealFails[0].detail ?? "").toMatch(/CANNOT OPEN|not interoperable/i);
    // 2. the corrupted port cannot even open GENUINE reference ciphertexts —
    //    the AAD-less dialect is incompatible in both directions, visibly
    const openFails = report.cases.filter((c) => c.id.startsWith("open/") && c.verdict === "fail");
    expect(openFails.length).toBe(6);
    // 3. the codified error contract is absent — negative inputs produce
    //    implementation-noise errors, never the frozen error classes
    const transplant = report.cases.find((c) => c.id === "neg/transplanted-subject");
    expect(transplant).toBeDefined();
    expect(transplant!.verdict).toBe("fail");
    expect(transplant!.detail ?? "").toMatch(/error class mismatch/);
  });
});
