/**
 * harness-fle-mesh-crypto.spec.ts — mesh custody crypto conformance END-USER
 * contract (W-FLE.2). End user: the implementer of an FLE custody port (any
 * language) who runs the harness against the fle-mesh-crypto golden and reads
 * the verdict report — whether wrapped-blob crypto, the rendezvous window
 * codec, and the fail-closed durability law conform. Persistent spec.
 */
import { test, expect, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

interface CaseVerdict { id: string; verdict: string; detail?: string }
interface Report {
  surface: string; totals: { pass: number; fail: number }; cases: CaseVerdict[];
}

const TS_TESTEE = "harness/testees/ts/fle-mesh-crypto-testee.ts";
const PY_TESTEE = "harness/testees/py/fle-mesh-crypto-testee.py";
const CORRUPTED_TESTEE = "harness/testees/corrupted/fle-mesh-crypto-testee-corrupted.ts";
const OUT_TS = "harness/out/report-fle-mesh-crypto-ts.json";
const OUT_PY = "harness/out/report-fle-mesh-crypto-py.json";
const OUT_CORRUPT = "harness/out/report-fle-mesh-crypto-corrupted.json";

function runHarness(testeeFile: string, outPath: string) {
  return spawnSync(
    "bun",
    ["harness/run.ts", "golden/fle-mesh-crypto/vectors.json", testeeFile, outPath],
    { encoding: "utf8", timeout: 120_000 },
  );
}
function readReport(p: string): Report {
  return JSON.parse(readFileSync(p, "utf8")) as Report;
}

describe("golden replayability — every fle-mesh-crypto case carries complete inputs", () => {
  const golden = JSON.parse(readFileSync("golden/fle-mesh-crypto/vectors.json", "utf8"));
  test("frozen unwrap vectors are genuine reference artifacts", () => {
    expect(golden.unwrap_frozen.length).toBeGreaterThanOrEqual(4);
    for (const v of golden.unwrap_frozen) {
      expect(v.wrapped.startsWith("wrapped:v1:"), `${v.id} violates frozen grammar`).toBe(true);
      expect(typeof v.plaintext_hex, `${v.id} missing plaintext`).toBe("string");
      expect(typeof v.roots, `${v.id} missing mesh roots`).toBe("object");
    }
  });
  test("the negative family covers the custody laws", () => {
    const ids = golden.neg.map((v: { id: string }) => v.id);
    // F11.3 — the durability law: wrap is fail-closed while the anchor
    // ceremony has not committed. The single most important custody rule.
    expect(ids).toContain("neg/wrap-unsealed-anchor");
    expect(ids).toContain("neg/tampered-blob");
    expect(ids).toContain("neg/generation-not-in-window");
  });
  test("the ratified asymmetry is censured — unwrap is NOT gated on the anchor", () => {
    const asym = golden.unwrap_frozen.find((v: { id: string }) => v.id === "unwrap/unsealed-anchor-still-reads");
    expect(asym, "the unsealed-anchor positive read case must exist — the asymmetry is ratified doctrine, not a detail").toBeDefined();
    expect(asym.sealed).toBe(false);
  });
});

describe("reference TS testee — calibration on the fle-mesh-crypto surface", () => {
  test("runner exits 0 and all 17 cases pass (5 unwrap_frozen + 4 wrap_interop + 2 window_codec + 6 neg)", () => {
    const r = runHarness(TS_TESTEE, OUT_TS);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    expect(existsSync(OUT_TS)).toBe(true);
    const report = readReport(OUT_TS);
    expect(report.surface).toBe("fle-mesh-crypto");
    expect(report.totals.pass).toBe(17);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });
});

describe("python port — conformance on the fle-mesh-crypto surface", () => {
  test("runner exits 0 and all 17 cases pass — byte-exact interop both directions", () => {
    const r = runHarness(PY_TESTEE, OUT_PY);
    expect(r.status, (r.stderr ?? "").slice(0, 400)).toBe(0);
    const report = readReport(OUT_PY);
    expect(report.totals.pass).toBe(17);
    expect(report.totals.fail).toBe(0);
    for (const c of report.cases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("the interop proof is genuine — reference unwraps python-wrapped blobs", () => {
    const report = readReport(OUT_PY);
    const wrapCases = report.cases.filter((c) => c.id.startsWith("wrap/"));
    expect(wrapCases.length).toBe(4);
    for (const c of wrapCases) expect(c.verdict, `${c.id}: ${c.detail}`).toBe("pass");
  });

  test("python honors the durability law — unsealed wrap refused, unsealed read allowed", () => {
    const report = readReport(OUT_PY);
    const unsealedWrap = report.cases.find((c) => c.id === "neg/wrap-unsealed-anchor");
    expect(unsealedWrap?.verdict, unsealedWrap?.detail).toBe("pass");
    const asym = report.cases.find((c) => c.id === "unwrap/unsealed-anchor-still-reads");
    expect(asym?.verdict, asym?.detail).toBe("pass");
  });
});

describe("negative-proof — an anchor-gate-less port is condemned with evidence", () => {
  test("corrupted testee (durability-law write gate omitted) fails visibly", () => {
    const r = runHarness(CORRUPTED_TESTEE, OUT_CORRUPT);
    expect(r.status).toBe(1);
    const report = readReport(OUT_CORRUPT);
    const unsealedWrap = report.cases.find((c) => c.id === "neg/wrap-unsealed-anchor");
    expect(unsealedWrap).toBeDefined();
    expect(unsealedWrap!.verdict).toBe("fail");
    // the exact evidence: the corrupted port SEALED ciphertext pre-ceremony —
    // the durability law violated in the open
    expect(unsealedWrap!.detail ?? "").toMatch(/SUCCEEDED/);
  });
});
