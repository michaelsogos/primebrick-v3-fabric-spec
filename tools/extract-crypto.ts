/**
 * extract-crypto — M1.2: golden vectors for fabric crypto (S8).
 * Deterministic where the design is deterministic (key derivation, fixed-iv
 * encryption), structural + behavioral where it is not (random-iv sealing).
 * Key material is FIXTURE-FAKE — never real fleet material.
 */
import { createCipheriv, createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  sealEnvelope, openEnvelope, isEnvelope,
  MessageIntegrityViolationError, MessageKeyUnknownError,
} from "../../primebrick-v3-sdk/src/nats/message-envelope.ts";
import { deriveMessageKey } from "../../primebrick-v3-sdk/src/nats/message-key-provider.ts";
import { extJsonParse, extJsonStringify } from "../../primebrick-v3-core/src/ext-json.ts";

const failures: string[] = [];
const b64url = (hex: string) => Buffer.from(hex, "hex").toString("base64url");

// fixture-fake material — documented as fake, never a real secret
const partA = "FIXTURE-FAKE-parte-A-attestation-material-000000000000";
const partB1 = "FIXTURE-FAKE-parte-B-gen-1";
const partB2 = "FIXTURE-FAKE-parte-B-gen-2";

// ── 1. key derivation vectors (fully deterministic) ───────────────────────
// R.26 async ripple: derivation is Web-Crypto async in the reference now —
// the digest is byte-identical by algorithm definition (HMAC-SHA256 has no
// implementation degrees of freedom), so the goldens are untouched.
const derivations = [];
for (const { gen, partB } of [
  { gen: 1, partB: partB1 }, { gen: 2, partB: partB2 }, { gen: 100, partB: partB1 },
]) {
  const key = await deriveMessageKey(partA, partB, gen);
  derivations.push({ id: `derive/gen-${gen}${gen === 100 ? "-same-partb" : ""}`, partA, partB, generation: gen, key_hex: Buffer.from(key).toString("hex"), key_len: key.length });
}
if (derivations[0].key_len !== 32) failures.push("derived key is not 32 bytes");
// cross-check: same input → same output; different gen/partB → different output
if (Buffer.from(await deriveMessageKey(partA, partB1, 1)).toString("hex") !== derivations[0].key_hex) failures.push("derivation not deterministic");
if (derivations[0].key_hex === derivations[2].key_hex) failures.push("gen-1 and gen-100 same key?!");

// ── 2. fixed-iv seal vectors (deterministic AES-256-GCM byte capture) ─────
const FIXED_IV = Buffer.from("000102030405060708090a0b", "hex"); // 12B fixture iv
function sealWithFixedIv(key: Uint8Array, generation: number, payload: unknown, headers: Record<string, string>) {
  const plaintext = extJsonStringify({ p: payload ?? null, h: headers });
  const cipher = createCipheriv("aes-256-gcm", key, FIXED_IV);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const sealed = Buffer.concat([ciphertext, cipher.getAuthTag()]);
  return { plaintext, wire: extJsonStringify({ enc: 1, gen: generation, iv: FIXED_IV.toString("base64url"), data: sealed.toString("base64url") }) };
}

const key1 = await deriveMessageKey(partA, partB1, 1);
const sealCases = [
  { id: "seal/simple-payload", payload: { op: "ping", n: 42 }, headers: {} },
  { id: "seal/with-sensitive-headers", payload: { x: 1 }, headers: { "x-primebrick-user": "fixture-user", "x-primebrick-permissions": "a,b" } },
  { id: "seal/bigint-payload", payload: { id: 9007199254740993n }, headers: {} },
  { id: "seal/null-payload", payload: null, headers: {} },
  { id: "seal/unicode", payload: { msg: "città €" }, headers: {} },
];
const sealVecs = [];
for (const c of sealCases) {
  const { plaintext, wire } = sealWithFixedIv(key1, 1, c.payload, c.headers);
  // verify the REAL openEnvelope accepts our manually-built envelope and returns exact data
  const opened = await openEnvelope(extJsonParse(wire) as never, (g) => (g === 1 ? key1 : null));
  if (extJsonStringify(opened.payload ?? null) !== extJsonStringify(c.payload ?? null))
    failures.push(`${c.id}: payload mismatch after open`);
  if (JSON.stringify(opened.headers) !== JSON.stringify(c.headers))
    failures.push(`${c.id}: headers mismatch after open`);
  sealVecs.push({ id: c.id, key_hex: Buffer.from(key1).toString("hex"), iv_hex: FIXED_IV.toString("hex"), generation: 1, plaintext, wire });
}

// ── 3. random-iv structural vector: real sealEnvelope roundtrips ──────────
const realWire = await sealEnvelope(key1, 1, { probe: true }, { h1: "v1" });
const parsed = extJsonParse(realWire) as never;
if (!isEnvelope(parsed)) failures.push("real seal output fails isEnvelope guard");
const realOpened = await openEnvelope(parsed, (g) => (g === 1 ? key1 : null));
if ((realOpened.payload as never as { probe: boolean }).probe !== true) failures.push("real roundtrip payload mismatch");
if (realOpened.headers.h1 !== "v1") failures.push("real roundtrip headers mismatch");
const structural = { wire_shape_keys: Object.keys(parsed as object).sort(), enc: Number((parsed as never as { enc: bigint }).enc), iv_b64url_len: (parsed as never as { iv: string }).iv.length };

// ── 4. negative vectors ───────────────────────────────────────────────────
const negs: { id: string; wire: string; keys: Record<string, string>; error: string }[] = [];
// tampered ciphertext: flip one byte in the middle of data
const tampered = extJsonParse(sealVecs[0].wire) as { enc: number; gen: number; iv: string; data: string };
const raw = Buffer.from(tampered.data, "base64url"); raw[5] ^= 0xff;
tampered.data = raw.toString("base64url");
const tamperedWire = extJsonStringify(tampered);
try { await openEnvelope(extJsonParse(tamperedWire) as never, () => key1); failures.push("tampered accepted!"); }
catch (e) { negs.push({ id: "neg/tampered-ciphertext", wire: tamperedWire, keys: { "1": Buffer.from(key1).toString("hex") }, error: e instanceof Error ? e.message.split(":")[0] : String(e) }); }
// unknown generation
try { await openEnvelope(extJsonParse(sealVecs[0].wire) as never, () => null); failures.push("unknown gen accepted!"); }
catch (e) { negs.push({ id: "neg/unknown-generation", wire: sealVecs[0].wire, keys: {}, error: e instanceof Error ? e.message.split(":")[0] : String(e) }); }
// wrong key (gen-2 key opens gen-1 envelope)
const wrongKey = await deriveMessageKey(partA, partB2, 2);
try { await openEnvelope(extJsonParse(sealVecs[0].wire) as never, () => wrongKey); failures.push("wrong key accepted!"); }
catch (e) { negs.push({ id: "neg/wrong-key", wire: sealVecs[0].wire, keys: { "1": Buffer.from(wrongKey).toString("hex") }, error: e instanceof Error ? e.message.split(":")[0] : String(e) }); }

const out = {
  surface: "fabric-crypto", version: 1,
  generated_by: "extract-crypto.ts running primebrick-v3-sdk nats/message-envelope+key-provider (reference implementation)",
  algorithm: "AES-256-GCM, iv 12B, tag 16B appended to ciphertext; key = HMAC-SHA256(partA, `${partB}:${generation}`)",
  wire_format: `ext-json {"enc":1,"gen":N,"iv":b64url(12B),"data":b64url(ct||tag)}; plaintext = extJsonStringify({p,h})`,
  key_derivation: derivations,
  seal_fixed_iv: sealVecs,
  structural_random_iv: structural,
  neg: negs,
};
writeFileSync("golden/crypto/vectors.json", JSON.stringify(out, null, 2) + "\n", { flag: "w" });
console.log(`derive=${derivations.length} seal=${sealVecs.length} neg=${negs.length} failures=${failures.length}`);
for (const f of failures) console.log("FAIL", f);
process.exit(failures.length ? 1 : 0);
