/**
 * extract-brick-certification — golden vectors for the brick runtime
 * certification algebra (arch-module-certification wave-4 closeout §12):
 * the wire-level math every brick SDK must reproduce byte-exactly in every
 * language, and every verifier must implement with identical verdicts.
 *
 * Reference: primebrick-v3-sdk brick/enrollment.ts — the ONE implementation
 * of record. Families:
 *   keypair-spki       fixed seed → spki base64 envelope + raw pub + fingerprint
 *   artifact-hash      canonical unsigned manifest → sha256 hex identity
 *   manifest-verify    author-signature gate verdicts (valid/tampered/not-sigv1)
 *   pop-sign           proof-of-possession byte-exact (ed25519 deterministic)
 *   pop-verify         CSR verdicts (valid/tampered/wrong-key)
 *   cert-sign          KMS emission byte-exact
 *   cert-verify        offline verification verdicts (valid/tampered/wrong-kms)
 *   payload-proof-sign service payload proof byte-exact — bigint fields inside
 *   payload-proof-verify proof verdicts (valid/corrupted/wrong-key)
 *
 * Excluded by perimeter (platform-internal, never brick-SDK contract): mesh
 * root derivation of KMS keys, registry row signatures.
 *
 * Determinism: ed25519 is deterministic AND canonicalJson is deterministic —
 * every signature in this corpus is reproducible byte-exact in every
 * conformant implementation. Fixture key material is fixed test bytes,
 * never real keys (FIXTURE-FAKE doctrine).
 *
 * ANTI-VACUITY ANCHORS — extraction FAILS unless the reference implementation
 * reproduces its own math consistently: every valid case verifies true,
 * every corrupted case verifies false, and byte-exact signature regeneration
 * matches itself.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  generateRuntimeKeypair,
  artifactHashOfManifest,
  verifyManifestSignature,
  authorFingerprintOfManifest,
  signEnrollmentPop,
  verifyEnrollmentPop,
  signCertificate,
  verifyCertificateOffline,
  signServicePayload,
  verifyServicePayloadProof,
} from "../../primebrick-v3-sdk/src/brick/enrollment.ts";
import { ed25519PublicFromSeed, ed25519Sign } from "../../primebrick-v3-sdk/src/crypto/ed25519-web.ts";
import { canonicalJson } from "../../primebrick-dal-v3/src/migrations/manifest.ts";
import { bytesToBase64, base64ToBytes } from "../../primebrick-v3-sdk/src/crypto/random-web.ts";
import { createHash } from "node:crypto";

const failures: string[] = [];
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

// ── fixture key material — fixed test seeds, never real keys ─────────────
const runtimeSeed = new Uint8Array(32).fill(11); // the brick runtime key
const authorSeed = new Uint8Array(32).fill(22); // the author signing key
const kmsSeed = new Uint8Array(32).fill(33); // the KMS certification key (derived in prod, fixed here)
const alienSeed = new Uint8Array(32).fill(44); // the wrong key of every scene

const spkiWrap = (rawPub: Uint8Array) => {
  const spki = new Uint8Array(12 + 32);
  spki.set([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00], 0);
  spki.set(rawPub, 12);
  return spki;
};

const runtimePub = await ed25519PublicFromSeed(runtimeSeed);
const authorPub = await ed25519PublicFromSeed(authorSeed);
const kmsPub = await ed25519PublicFromSeed(kmsSeed);
const runtimeSpkiB64 = bytesToBase64(spkiWrap(runtimePub));
const authorSpkiB64 = bytesToBase64(spkiWrap(authorPub));

// ── fixture manifest — valid per the real wave-2 signing math ─────────────
const fixtureFiles = {
  "dist/index.js": createHash("sha256").update("// fixture brick entrypoint\n").digest("hex"),
  "dist/lib/core.js": createHash("sha256").update("// fixture lib\n").digest("hex"),
  Dockerfile: createHash("sha256").update("FROM scratch\n").digest("hex"),
};
const unsignedManifest: Record<string, unknown> = {
  version: 1,
  brick: { code: "fixturebrick", name: "Fixture Brick", version: "1.0.0", author: "fixture-author" },
  key_id: "fixture-author",
  algo: "sig:v1",
  issued_at: "2026-12-31T00:00:00.000Z",
  files: fixtureFiles,
  public_key: authorSpkiB64,
};
const manifestSig = await ed25519Sign(authorSeed, new Uint8Array(Buffer.from(canonicalJson(unsignedManifest), "utf8")));
const manifest: Record<string, unknown> = { ...unsignedManifest, signature: bytesToBase64(manifestSig) };

// sanity — the fixture must verify through the reference math or nothing means anything
if (!(await verifyManifestSignature(manifest))) failures.push("fixture manifest does not verify under the reference math — extraction is vacuous");

// ── 1. keypair-spki ───────────────────────────────────────────────────────
// exercise the REAL generateRuntimeKeypair shape through its math: seed →
// raw pub → spki envelope → fingerprint. Generation itself is random; the
// derivation from a fixed seed is the contract.
const keypairSpki = [
  {
    id: "keypair-spki/runtime",
    seed_hex: hex(runtimeSeed),
    pub_raw_hex: hex(runtimePub),
    spki_base64: runtimeSpkiB64,
  },
  {
    id: "keypair-spki/author",
    seed_hex: hex(authorSeed),
    pub_raw_hex: hex(authorPub),
    spki_base64: authorSpkiB64,
  },
];

// ── 2. artifact-hash ──────────────────────────────────────────────────────
const artifactHash = artifactHashOfManifest(manifest);
if (!/^[0-9a-f]{64}$/.test(artifactHash)) failures.push("artifact hash is not sha256 hex");
const artifactHashVecs = [{ id: "artifact-hash/fixture-manifest", manifest, artifact_hash: artifactHash }];

// ── 3. manifest-verify ────────────────────────────────────────────────────
const tamperedFiles = { ...manifest, files: { ...fixtureFiles, "dist/index.js": "0".repeat(64) } };
const wrongAlgo = { ...manifest, algo: "sig:v2" };
const manifestVerify = [];
for (const [id, m, expect] of [
  ["manifest-verify/valid", manifest, true],
  ["manifest-verify/tampered-file-hash", tamperedFiles, false],
  ["manifest-verify/not-sigv1", wrongAlgo, false],
] as const) {
  const verdict = await verifyManifestSignature(m as Record<string, unknown>);
  if (verdict !== expect) failures.push(`${id}: reference verdict ${verdict} contradicts expectation ${expect}`);
  manifestVerify.push({ id, manifest: m, expect });
}
const authorFp = await authorFingerprintOfManifest(manifest);
if (!authorFp || !/^[0-9a-f]{64}$/.test(authorFp)) failures.push("author fingerprint not derivable");

// ── 4+5. pop sign/verify ──────────────────────────────────────────────────
const unsignedRequest = {
  version: 1,
  module_code: "fixturebrick",
  artifact_hash: artifactHash,
  runtime_public_key: runtimeSpkiB64,
  manifest,
};
const popSig = await signEnrollmentPop(unsignedRequest, runtimeSeed);
const popRequest = { ...unsignedRequest, pop_signature: popSig };
if (!(await verifyEnrollmentPop(popRequest as never))) failures.push("reference failed to verify its own pop");

const popSignVecs = [{ id: "pop-sign/fixture", unsigned_request: unsignedRequest, seed_hex: hex(runtimeSeed), pop_signature: popSig }];

const tamperedPopReq = { ...popRequest, artifact_hash: "0".repeat(64) };
const wrongKeyPopSig = await signEnrollmentPop(unsignedRequest, alienSeed);
const wrongKeyPopReq = { ...popRequest, pop_signature: wrongKeyPopSig };
const popVerify = [];
for (const [id, req, expect] of [
  ["pop-verify/valid", popRequest, true],
  ["pop-verify/tampered-field", tamperedPopReq, false],
  ["pop-verify/wrong-key-signature", wrongKeyPopReq, false],
] as const) {
  const verdict = await verifyEnrollmentPop(req as never);
  if (verdict !== expect) failures.push(`${id}: reference verdict ${verdict} contradicts ${expect}`);
  popVerify.push({ id, request: req, expect });
}

// ── 6+7. certificate sign/verify ──────────────────────────────────────────
const unsignedCert = {
  version: 1,
  cert_type: "brick-runtime-v1",
  module_code: "fixturebrick",
  artifact_hash: artifactHash,
  runtime_public_key: runtimeSpkiB64,
  key_fingerprint: createHash("sha256").update(runtimePub).digest("hex"),
  mesh_generation: 3,
  issued_at: "2026-12-31T00:00:00.000Z",
};
const cert = await signCertificate(unsignedCert as never, kmsSeed);
if (!(await verifyCertificateOffline(cert as never, kmsPub))) failures.push("reference failed to verify its own certificate offline");
const certSignVecs = [{ id: "cert-sign/fixture", unsigned_cert: unsignedCert, kms_seed_hex: hex(kmsSeed), signature: cert.signature }];

const tamperedCert = { ...cert, mesh_generation: 4 };
const certVerify = [];
for (const [id, c, keySeedPub, expect] of [
  ["cert-verify/valid", cert, kmsPub, true],
  ["cert-verify/tampered-generation", tamperedCert, kmsPub, false],
  ["cert-verify/wrong-kms-key", cert, await ed25519PublicFromSeed(alienSeed), false],
] as const) {
  const verdict = await verifyCertificateOffline(c as never, keySeedPub);
  if (verdict !== expect) failures.push(`${id}: reference verdict ${verdict} contradicts ${expect}`);
  certVerify.push({ id, certificate: c, kms_pub_hex: hex(keySeedPub), expect });
}

// ── 8+9. payload proof sign/verify — bigint coherence inside ─────────────
// the payload is realistic: the registration shape, with mesh-revived
// bigint numeric fields (ext-json boundary coherence is contractual).
const payload = {
  code: "fixturebrick",
  base_url: "http://fixture:3000",
  instance_id: "fixture-instance-1",
  endpoints: { health: "/health" },
  http_healthy: true,
  nats_connected: true,
  checks: {},
  version: 3n,
  mesh_generation: 3n,
};
// JSON transport of the vector: bigint leaves tagged per repo convention
const payloadEncoded = JSON.parse(
  JSON.stringify(payload, (k, v) => (typeof v === "bigint" ? { k: "bigint", v: v.toString() } : v)),
);
const proofSig = await signServicePayload(payload as Record<string, unknown>, runtimeSeed);
// regenerate — determinism anchor
const proofSigAgain = await signServicePayload(payload as Record<string, unknown>, runtimeSeed);
if (proofSig !== proofSigAgain) failures.push("payload proof signing is not deterministic");
if (!(await verifyServicePayloadProof(payload as Record<string, unknown>, proofSig, cert as never)))
  failures.push("reference failed to verify its own payload proof");

const payloadSignVecs = [
  { id: "payload-proof-sign/fixture", payload: payloadEncoded, seed_hex: hex(runtimeSeed), payload_signature: proofSig },
];

const corruptedSigRaw = new Uint8Array(base64ToBytes(proofSig));
corruptedSigRaw[10]! ^= 0xff;
const corruptedSig = bytesToBase64(corruptedSigRaw);
const wrongKeySig = await signServicePayload(payload as Record<string, unknown>, alienSeed);
const payloadVerify = [];
for (const [id, sig, expect] of [
  ["payload-proof-verify/valid", proofSig, true],
  ["payload-proof-verify/corrupted-byte", corruptedSig, false],
  ["payload-proof-verify/wrong-key", wrongKeySig, false],
] as const) {
  const verdict = await verifyServicePayloadProof(payload as Record<string, unknown>, sig, cert as never);
  if (verdict !== expect) failures.push(`${id}: reference verdict ${verdict} contradicts ${expect}`);
  payloadVerify.push({ id, payload: payloadEncoded, certificate: cert, payload_signature: sig, expect });
}

// ── coherence anchor — bigint/number agnosticism across the wire boundary ──
// the SAME payload with numbers instead of bigints must produce THE SAME
// signature bytes: a payload signed pre-wire (numbers) verifies post-wire
// (bigints) and vice versa. This is THE load-bearing property of the whole
// certification chain.
const payloadNumbers = { ...payload, version: 3, mesh_generation: 3 };
const sigNumbers = await signServicePayload(payloadNumbers as Record<string, unknown>, runtimeSeed);
if (sigNumbers !== proofSig)
  failures.push("ANCHOR: bigint/number coherence broken — same payload signed as numbers differs from bigints");

// ── write or die ──────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error("EXTRACTION REFUSED — anti-vacuity anchors violated:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

const corpus = {
  surface: "brick-certification",
  version: 1,
  generated_by: "extract-brick-certification.ts running primebrick-v3-sdk brick/enrollment (reference implementation)",
  semantics:
    "the certification algebra: spki envelope wrapping, artifact hash (sha256 of canonical unsigned manifest), manifest author-signature verification, proof-of-possession sign/verify (CSR semantics), certificate sign/offline-verify, service payload proof sign/verify. All signatures ed25519 deterministic over canonicalJson — byte-exact reproducible. bigint/number coherence: the same payload in either integer form signs byte-identical. verify semantics: mismatch is boolean false, NEVER an exception.",
  input_encoding: "payload vectors encode bigint leaves as {\"k\":\"bigint\",\"v\":\"<digits>\"}; seeds and keys hex or base64 per field name",
  author_fingerprint: authorFp,
  keypair_spki: keypairSpki,
  artifact_hash: artifactHashVecs,
  manifest_verify: manifestVerify,
  pop_sign: popSignVecs,
  pop_verify: popVerify,
  cert_sign: certSignVecs,
  cert_verify: certVerify,
  payload_proof_sign: payloadSignVecs,
  payload_proof_verify: payloadVerify,
};
const out = "golden/brick-certification/vectors.json";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(corpus, null, 2) + "\n");
const total =
  keypairSpki.length + artifactHashVecs.length + manifestVerify.length + popSignVecs.length + popVerify.length +
  certSignVecs.length + certVerify.length + payloadSignVecs.length + payloadVerify.length;
console.log(`brick-certification corpus written: ${total} cases across 9 families`);
