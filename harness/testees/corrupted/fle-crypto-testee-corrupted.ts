/**
 * fle-crypto-testee-corrupted — negative-proof testee (never shipped).
 * The classic naive-port mistake: AES-256-GCM implemented correctly BUT
 * the subject-AAD binding omitted — the one line a porter misses when
 * porting "the encryption" without reading the binding contract. Such a
 * port self-roundtrips perfectly (the corruption is invisible in isolation)
 * but: (a) the reference cannot open its ciphertexts (interop dead), and
 * (b) transplanted ciphertexts OPEN SUCCESSFULLY — the anti-forensic
 * binding is absent. Everything else is correct, so verdicts isolate the
 * AAD corruption exactly.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as readline from "node:readline";

interface Req { id: string; op: "seal" | "open"; input: never }

const IV_BYTES = 12;
const TAG_BYTES = 16;

function corruptedSeal(dek: Uint8Array, subject: string, plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  // CORRUPTION: cipher.setAAD(subject) never called — the binding is absent
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const payload = Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url");
  return `enc:v1:${subject}:${payload}`;
}

function corruptedOpen(dek: Uint8Array, value: string): string {
  const match = /^enc:v1:([^:]+):([A-Za-z0-9_-]+=*)$/.exec(value);
  if (!match) throw new Error("FieldCiphertextFormatError: not a v1 field ciphertext");
  const raw = Buffer.from(match[2]!, "base64url");
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(raw.length - TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES, raw.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", dek, iv);
  // CORRUPTION: decipher.setAAD(subject) never called — transplants open fine
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "seal") {
      const i = req.input as { key_hex: string; subject: string; plaintext: string };
      resp = { id: req.id, ok: true, output: { k: "wire", v: corruptedSeal(new Uint8Array(Buffer.from(i.key_hex, "hex")), i.subject, i.plaintext) } };
    } else {
      const i = req.input as { key_hex: string; wire: string };
      resp = { id: req.id, ok: true, output: { k: "text", v: corruptedOpen(new Uint8Array(Buffer.from(i.key_hex, "hex")), i.wire) } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
