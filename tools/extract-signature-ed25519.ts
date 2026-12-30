/**
 * extract-signature-ed25519 — golden vectors for the ed25519 signature
 * contract (arch-module-certification wave 1). Fully deterministic by
 * algorithm definition (RFC 8032): every byte in this corpus is reproducible
 * in every conformant implementation, in every language.
 *
 * ANTI-VACUITY ANCHORS — this extraction FAILS unless the reference
 * implementation reproduces the exact bytes measured identical across
 * python cryptography + rust ed25519-dalek + bun webcrypto in the design
 * probes (arch-module-certification §3.6). The contract is born
 * cross-verified against independent implementations, never self-referential.
 *
 * Key material is FIXTURE bytes — fixed test seeds, never real key material.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  ed25519PublicFromSeed, ed25519Sign, ed25519Verify, ed25519FingerprintHex,
} from "../../primebrick-v3-sdk/src/crypto/ed25519-web.ts";

const failures: string[] = [];
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));

// ── fixture seeds (test material, never real keys) ────────────────────────
const seedZero = new Uint8Array(32); // 0x00×32 — clamping edge
const seedSeven = new Uint8Array(32).fill(7); // THE ANCHOR seed
const seedFf = new Uint8Array(32).fill(0xff); // clamping edge
const seedMixed = new Uint8Array(32).map((_, i) => i); // 0x00..0x1F pattern

// the anchored bytes — measured identical in python+rust+bun design probes
const ANCHOR_PUB = "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c";
const ANCHOR_SIG =
  "f5c2f8e636698b4ae88bc40d5b4ba43bf5537dfd50c2d431c3a3fc080e2664f73" +
  "da208f9f9ffd4325c41c2760cda825d93902240267c5866087c5ace9fab8d0a";

// ── 1. derive-public vectors (4) ──────────────────────────────────────────
const seeds = [
  { id: "seed-zero", seed: seedZero },
  { id: "seed-seven", seed: seedSeven },
  { id: "seed-ff", seed: seedFf },
  { id: "seed-mixed", seed: seedMixed },
];
const derivePublic = [];
const pubs = new Map<string, Uint8Array>();
for (const s of seeds) {
  const pub = await ed25519PublicFromSeed(s.seed);
  pubs.set(s.id, pub);
  derivePublic.push({ id: `derive-public/${s.id}`, seed_hex: hex(s.seed), pub_hex: hex(pub) });
}
if (derivePublic.find((c) => c.id === "derive-public/seed-seven")!.pub_hex !== ANCHOR_PUB)
  failures.push("ANCHOR VIOLATION: derive-public/seed-seven does not reproduce the python+rust+bun measured public key");
const distinctPubs = new Set(derivePublic.map((c) => c.pub_hex));
if (distinctPubs.size !== 4) failures.push("distinct seeds produced colliding public keys?!");

// ── 2. sign vectors (6) ───────────────────────────────────────────────────
const utf8 = new TextEncoder();
const msgEmpty = new Uint8Array(0);
const msgPrimebrick = utf8.encode("primebrick");
const msgUtf8 = utf8.encode("città €");
const msgBinary = new Uint8Array(256).map((_, i) => i); // every byte value once
const msgLong = new Uint8Array(4096).map((_, i) => i % 256); // 4KiB pattern

const signCases = [
  { id: "sign/empty-message", seed: seedSeven, message: msgEmpty },
  { id: "sign/primebrick-anchor", seed: seedSeven, message: msgPrimebrick },
  { id: "sign/utf8-multibyte", seed: seedSeven, message: msgUtf8 },
  { id: "sign/binary-all-bytes", seed: seedZero, message: msgBinary },
  { id: "sign/long-4kib", seed: seedFf, message: msgLong },
  { id: "sign/different-key-same-message", seed: seedMixed, message: msgPrimebrick },
];
const signVecs = [];
const sigs = new Map<string, Uint8Array>();
for (const c of signCases) {
  const sig = await ed25519Sign(c.seed, c.message);
  sigs.set(c.id, sig);
  signVecs.push({ id: c.id, seed_hex: hex(c.seed), message_hex: hex(c.message), sig_hex: hex(sig) });
}
if (signVecs.find((c) => c.id === "sign/primebrick-anchor")!.sig_hex !== ANCHOR_SIG)
  failures.push("ANCHOR VIOLATION: sign/primebrick-anchor does not reproduce the python+rust+bun measured signature");
// determinism: same input twice, byte-identical output
const again = await ed25519Sign(seedSeven, msgPrimebrick);
if (hex(again) !== ANCHOR_SIG) failures.push("signing is not deterministic — same input produced different output");
// different key over the same message MUST produce a different signature
if (signVecs.find((c) => c.id === "sign/different-key-same-message")!.sig_hex === ANCHOR_SIG)
  failures.push("different key produced the anchor signature?!");
for (const c of signVecs) if (c.sig_hex.length !== 128) failures.push(`${c.id}: signature is not 64 bytes`);

// ── 3. verify-ok vectors (3) — correct combinations must verify true ──────
const verifyOk = [];
for (const [id, seedId, signId] of [
  ["verify-ok/primebrick-anchor", "seed-seven", "sign/primebrick-anchor"],
  ["verify-ok/empty-message", "seed-seven", "sign/empty-message"],
  ["verify-ok/binary-all-bytes", "seed-zero", "sign/binary-all-bytes"],
] as const) {
  const sc = signCases.find((c) => c.id === signId)!;
  const pub = pubs.get(seedId)!;
  const sig = sigs.get(signId)!;
  if (!(await ed25519Verify(pub, sc.message, sig))) failures.push(`${id}: reference implementation failed to verify its own signature`);
  verifyOk.push({ id, pub_hex: hex(pub), message_hex: hex(sc.message), sig_hex: hex(sig) });
}

// ── 4. verify-reject vectors (4) — mismatches must be boolean false ───────
const anchorPub = pubs.get("seed-seven")!;
const anchorSig = sigs.get("sign/primebrick-anchor")!;
const flippedSig = new Uint8Array(anchorSig);
flippedSig[0]! ^= 1;
const utf8Case = signCases.find((c) => c.id === "sign/utf8-multibyte")!;
const flippedMsg = new Uint8Array(utf8Case.message);
flippedMsg[2]! ^= 1;
const reversedSig = new Uint8Array(anchorSig).reverse();

const rejectCases = [
  { id: "verify-reject/flipped-signature-byte", pub: anchorPub, message: msgPrimebrick, sig: flippedSig },
  { id: "verify-reject/flipped-message-byte", pub: anchorPub, message: flippedMsg, sig: sigs.get("sign/utf8-multibyte")! },
  { id: "verify-reject/wrong-public-key", pub: pubs.get("seed-mixed")!, message: msgPrimebrick, sig: anchorSig },
  { id: "verify-reject/reversed-signature", pub: anchorPub, message: msgPrimebrick, sig: reversedSig },
];
const verifyReject = [];
for (const c of rejectCases) {
  const result = await ed25519Verify(c.pub, c.message, c.sig);
  if (result !== false) failures.push(`${c.id}: reference implementation ACCEPTED a corrupted verification — anti-vacuity breach`);
  verifyReject.push({ id: c.id, pub_hex: hex(c.pub), message_hex: hex(c.message), sig_hex: hex(c.sig) });
}

// ── 5. fingerprint vectors (2) — sha256 hex lowercase of the raw pub ─────
const fingerprint = [];
for (const seedId of ["seed-seven", "seed-zero"] as const) {
  const pub = pubs.get(seedId)!;
  const fp = await ed25519FingerprintHex(pub);
  if (!/^[0-9a-f]{64}$/.test(fp)) failures.push(`fingerprint/${seedId}: not 64 lowercase hex chars`);
  fingerprint.push({ id: `fingerprint/${seedId}`, pub_hex: hex(pub), fingerprint_hex: fp });
}

// ── 6. negative vectors (5) — malformed input lengths carry stable codes ──
const negs: { id: string; op: string; input: Record<string, string>; error: string }[] = [];
const expectError = async (id: string, op: string, input: Record<string, string>, code: string, run: () => Promise<unknown>) => {
  try {
    await run();
    failures.push(`${id}: malformed input was ACCEPTED — no error thrown`);
  } catch (e) {
    const text = String(e);
    if (!text.includes(code)) failures.push(`${id}: error lacks contractual code ${code} — got ${text.slice(0, 120)}`);
    else negs.push({ id, op, input, error: code });
  }
};
await expectError("neg/seed-31-bytes", "derive-public", { seed_hex: hex(new Uint8Array(31)) }, "ED25519_INVALID_SEED_LENGTH",
  () => ed25519PublicFromSeed(new Uint8Array(31)));
await expectError("neg/seed-33-bytes", "derive-public", { seed_hex: hex(new Uint8Array(33)) }, "ED25519_INVALID_SEED_LENGTH",
  () => ed25519Sign(new Uint8Array(33), msgEmpty));
await expectError("neg/public-key-31-bytes", "verify", { pub_hex: hex(new Uint8Array(31)), message_hex: "", sig_hex: hex(new Uint8Array(64)) }, "ED25519_INVALID_PUBLIC_KEY_LENGTH",
  () => ed25519Verify(new Uint8Array(31), msgEmpty, new Uint8Array(64)));
await expectError("neg/signature-63-bytes", "verify", { pub_hex: hex(anchorPub), message_hex: "", sig_hex: hex(new Uint8Array(63)) }, "ED25519_INVALID_SIGNATURE_LENGTH",
  () => ed25519Verify(anchorPub, msgEmpty, new Uint8Array(63)));
await expectError("neg/signature-65-bytes", "verify", { pub_hex: hex(anchorPub), message_hex: "", sig_hex: hex(new Uint8Array(65)) }, "ED25519_INVALID_SIGNATURE_LENGTH",
  () => ed25519Verify(anchorPub, msgEmpty, new Uint8Array(65)));
if (negs.length !== 5) failures.push(`expected 5 negative vectors, produced ${negs.length}`);

// ── write or die ──────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error("EXTRACTION REFUSED — anti-vacuity anchors violated:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

const corpus = {
  surface: "signature-ed25519",
  version: 1,
  generated_by: "extract-signature-ed25519.ts running primebrick-v3-sdk crypto/ed25519-web (reference implementation)",
  algorithm: "ed25519 RFC 8032 deterministic; seed 32B raw, public key 32B raw, signature 64B raw; fingerprint = lowercase hex SHA-256 of the raw public key",
  verify_semantics: "mismatch is boolean false, NEVER an exception; malformed input lengths throw with stable codes ED25519_INVALID_*_LENGTH",
  derive_public: derivePublic,
  sign: signVecs,
  verify_ok: verifyOk,
  verify_reject: verifyReject,
  fingerprint,
  neg: negs,
};
const out = "golden/signature-ed25519/vectors.json";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(corpus, null, 2) + "\n");
const total = derivePublic.length + signVecs.length + verifyOk.length + verifyReject.length + fingerprint.length + negs.length;
console.log(`signature-ed25519 corpus written: ${total} cases (${derivePublic.length} derive-public, ${signVecs.length} sign, ${verifyOk.length} verify-ok, ${verifyReject.length} verify-reject, ${fingerprint.length} fingerprint, ${negs.length} neg)`);
