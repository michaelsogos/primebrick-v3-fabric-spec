/**
 * brick-certification-testee (TS reference) — thin stdin/stdout adapter
 * over the REAL reference implementation primebrick-v3-sdk brick/enrollment.
 * Per testee-protocol.md: execute and report, never judge.
 * Ops: keypair-spki / artifact-hash / manifest-verify / pop-sign / pop-verify
 * / cert-sign / cert-verify / payload-proof-sign / payload-proof-verify.
 */
import * as readline from "node:readline";
import {
  artifactHashOfManifest,
  verifyManifestSignature,
  signEnrollmentPop,
  verifyEnrollmentPop,
  signCertificate,
  verifyCertificateOffline,
  signServicePayload,
  verifyServicePayloadProof,
} from "../../../../primebrick-v3-sdk/src/brick/enrollment.ts";
import { ed25519PublicFromSeed } from "../../../../primebrick-v3-sdk/src/crypto/ed25519-web.ts";
import { bytesToBase64 } from "../../../../primebrick-v3-sdk/src/crypto/random-web.ts";

interface Req { id: string; op: string; input: never }

const unhex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

function materialize(node: unknown): unknown {
  if (node !== null && typeof node === "object") {
    if (Array.isArray(node)) return node.map(materialize);
    const keys = Object.keys(node as object);
    const rec = node as Record<string, unknown>;
    if (keys.length === 2 && rec.k === "bigint") return BigInt(rec.v as string);
    return Object.fromEntries(keys.map((k) => [k, materialize(rec[k])]));
  }
  return node;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    const i = req.input as Record<string, never>;
    if (req.op === "keypair-spki") {
      const seed = unhex(i.seed_hex as unknown as string);
      const rawPub = await ed25519PublicFromSeed(seed);
      const spki = new Uint8Array(12 + 32);
      spki.set([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00], 0);
      spki.set(rawPub, 12);
      resp = { id: req.id, ok: true, output: { k: "object", v: { pub_raw_hex: Array.from(rawPub).map((x) => x.toString(16).padStart(2, "0")).join(""), spki_base64: bytesToBase64(spki) } } };
    } else if (req.op === "artifact-hash") {
      resp = { id: req.id, ok: true, output: { k: "string", v: artifactHashOfManifest(materialize(i.manifest) as Record<string, unknown>) } };
    } else if (req.op === "manifest-verify") {
      resp = { id: req.id, ok: true, output: { k: "bool", v: await verifyManifestSignature(materialize(i.manifest) as Record<string, unknown>) } };
    } else if (req.op === "pop-sign") {
      const sig = await signEnrollmentPop(materialize(i.unsigned_request) as never, unhex(i.seed_hex as unknown as string));
      resp = { id: req.id, ok: true, output: { k: "string", v: sig } };
    } else if (req.op === "pop-verify") {
      resp = { id: req.id, ok: true, output: { k: "bool", v: await verifyEnrollmentPop(materialize(i.request) as never) } };
    } else if (req.op === "cert-sign") {
      const cert = await signCertificate(materialize(i.unsigned_cert) as never, unhex(i.kms_seed_hex as unknown as string));
      resp = { id: req.id, ok: true, output: { k: "string", v: cert.signature } };
    } else if (req.op === "cert-verify") {
      const verdict = await verifyCertificateOffline(materialize(i.certificate) as never, unhex(i.kms_pub_hex as unknown as string));
      resp = { id: req.id, ok: true, output: { k: "bool", v: verdict } };
    } else if (req.op === "payload-proof-sign") {
      const sig = await signServicePayload(materialize(i.payload) as Record<string, unknown>, unhex(i.seed_hex as unknown as string));
      resp = { id: req.id, ok: true, output: { k: "string", v: sig } };
    } else if (req.op === "payload-proof-verify") {
      const verdict = await verifyServicePayloadProof(materialize(i.payload) as Record<string, unknown>, i.payload_signature as unknown as string, materialize(i.certificate) as never);
      resp = { id: req.id, ok: true, output: { k: "bool", v: verdict } };
    } else {
      resp = { id: req.id, ok: false, error: `unknown op ${req.op}` };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
