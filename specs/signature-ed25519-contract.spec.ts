/**
 * signature-ed25519 behavioral contract — the END-USER result of
 * arch-module-certification wave 1. The ed25519 primitive (RFC 8032,
 * deterministic) is the root of the whole module-certification program:
 * author signing at build, artifact verification at install, runtime
 * challenge-response at boot. Every language implementation must produce
 * and consume byte-identical output — a one-bit divergence in any port
 * breaks cross-language verification silently in production.
 *
 * What this spec pins (never the mechanism):
 * 1. the golden corpus exists with the contractual shape — 4+6+3+4+2+5
 *    = 24 cases across derive-public/sign/verify-ok/verify-reject/
 *    fingerprint/neg;
 * 2. the ANCHORED vectors are inside the corpus: seed 0x07×32 over the
 *    message "primebrick" must carry pub ea4a6c63…d22c and signature
 *    f5c2f8e6…b8d0a — the exact bytes measured identical across
 *    python+rust+bun in the design probes (arch-module-certification §3.6);
 * 3. both lane testees (ts reference + py port) exist and are measured
 *    green 24/24 each by the central harness;
 * 4. the verify-reject cases pin the critical semantics: signature
 *    mismatch is boolean false, NEVER an exception — an always-true or
 *    throw-on-mismatch implementation fails by construction.
 *
 * RED-first: the golden, extraction, driver, testees and reports do not
 * exist yet — every assertion below fails until the wave lands.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/signature-ed25519/vectors.json";
const TS_TESTEE = "harness/testees/ts/signature-ed25519-testee.ts";
const PY_TESTEE = "harness/testees/py/signature-ed25519-testee.py";
const REPORT_TS = "harness/out/report-signature-ed25519-ts.json";
const REPORT_PY = "harness/out/report-signature-ed25519-py.json";

const ANCHOR_PUB = "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c";
const ANCHOR_SIG =
  "f5c2f8e636698b4ae88bc40d5b4ba43bf5537dfd50c2d431c3a3fc080e2664f73" +
  "da208f9f9ffd4325c41c2760cda825d93902240267c5866087c5ace9fab8d0a";

describe("signature-ed25519 contract — corpus shape and anchored vectors (wave 1)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/signature-ed25519/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("signature-ed25519");
    expect(Array.isArray(v.derive_public)).toBe(true);
    expect(v.derive_public.length).toBe(4);
    expect(Array.isArray(v.sign)).toBe(true);
    expect(v.sign.length).toBe(6);
    expect(Array.isArray(v.verify_ok)).toBe(true);
    expect(v.verify_ok.length).toBe(3);
    expect(Array.isArray(v.verify_reject)).toBe(true);
    expect(v.verify_reject.length).toBe(4);
    expect(Array.isArray(v.fingerprint)).toBe(true);
    expect(v.fingerprint.length).toBe(2);
    expect(Array.isArray(v.neg)).toBe(true);
    expect(v.neg.length).toBe(5);
  });

  test("the anchored cross-language vector is in the corpus — python+rust+bun measured bytes", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const derive = v.derive_public.find((c: any) => c.id === "derive-public/seed-seven");
    expect(derive, "derive-public/seed-seven case missing").toBeTruthy();
    expect(derive.pub_hex).toBe(ANCHOR_PUB);
    const sign = v.sign.find((c: any) => c.id === "sign/primebrick-anchor");
    expect(sign, "sign/primebrick-anchor case missing").toBeTruthy();
    expect(sign.sig_hex).toBe(ANCHOR_SIG);
    expect(sign.sig_hex.length).toBe(128);
  });

  test("fingerprint cases pin sha256-hex-lowercase of the raw public key, 64 chars", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    for (const c of v.fingerprint) {
      expect(typeof c.fingerprint_hex).toBe("string");
      expect(c.fingerprint_hex).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test("negative cases pin the error codes, never silent acceptance of malformed input", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const codes = v.neg.map((c: any) => c.error);
    expect(codes).toContain("ED25519_INVALID_SEED_LENGTH");
    expect(codes).toContain("ED25519_INVALID_PUBLIC_KEY_LENGTH");
    expect(codes).toContain("ED25519_INVALID_SIGNATURE_LENGTH");
  });

  test("the typescript reference testee and the python testee both exist", () => {
    expect(existsSync(TS_TESTEE), "ts testee missing").toBe(true);
    expect(existsSync(PY_TESTEE), "py testee missing").toBe(true);
  });

  test("the ts reference is measured green 24/24 by the central harness", () => {
    expect(existsSync(REPORT_TS), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT_TS, "utf8"));
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBe(24);
  });

  test("the py port is measured green 24/24 by the central harness — inside the dev container", () => {
    expect(existsSync(REPORT_PY), "run the harness against the py testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT_PY, "utf8"));
    expect(r.totals.fail).toBe(0);
    expect(r.totals.pass).toBe(24);
  });

  test("verify-reject outcomes are boolean false in both reports — never errors, never true", () => {
    expect(existsSync(REPORT_TS)).toBe(true);
    expect(existsSync(REPORT_PY)).toBe(true);
    for (const rp of [REPORT_TS, REPORT_PY]) {
      const r = JSON.parse(readFileSync(rp, "utf8"));
      const rejects = r.cases.filter((c: any) => c.id.startsWith("verify-reject/"));
      expect(rejects.length).toBe(4);
      for (const c of rejects) {
        expect(c.verdict, `${rp} ${c.id}: reject case must pass as boolean false`).toBe("pass");
      }
    }
  });
});
