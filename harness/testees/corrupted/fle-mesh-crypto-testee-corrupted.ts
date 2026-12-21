/**
 * fle-mesh-crypto-testee-corrupted — negative-proof testee (never shipped).
 * The corruption: the anchor-seal write gate omitted — wrap proceeds with
 * root presence alone, so ciphertext is born BEFORE the durability chain
 * completes. This is THE law of FLE custody (F11.3): keys must die exactly
 * when data dies, and a DEK wrapped pre-anchor can vanish with a volatile
 * mesh while its ciphertext persists — unrecoverable encrypted data, the
 * exact disaster the gate exists to prevent. Everything else correct, so
 * the verdict isolates the durability-law violation.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as readline from "node:readline";

interface Req { id: string; op: "wrap" | "unwrap" | "encode_window" | "decode_window"; input: never }

const IV_BYTES = 12;
const TAG_BYTES = 16;

function b64url(buf: Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "wrap") {
      const i = req.input as { roots: Record<string, string>; sealed: boolean; plaintext_hex: string };
      const gens = Object.keys(i.roots).map(Number);
      if (gens.length === 0) throw new Error("FleCustodyUnsealedError: no root in mesh");
      const current = Math.max(...gens);
      const root = Buffer.from(i.roots[String(current)]!, "hex");
      // CORRUPTION: i.sealed never consulted — the anchor write gate is absent,
      // ciphertext born pre-ceremony, the key-durability law dead.
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", root, iv);
      const ct = Buffer.concat([cipher.update(new Uint8Array(Buffer.from(i.plaintext_hex, "hex"))), cipher.final()]);
      const packed = Buffer.concat([iv, ct, cipher.getAuthTag()]);
      resp = { id: req.id, ok: true, output: { k: "wire", v: `wrapped:v1:${current}:${b64url(packed)}` } };
    } else if (req.op === "unwrap") {
      const i = req.input as { roots: Record<string, string>; sealed: boolean; wrapped: string };
      const match = /^wrapped:v1:(\d+):([A-Za-z0-9_-]+=*)$/.exec(i.wrapped);
      if (!match) throw new Error("WrappedBlobFormatError: not a v1 wrapped blob");
      const gen = Number(match[1]);
      const rootHex = i.roots[String(gen)];
      if (!rootHex) throw new Error(`KmsOperationError: root generation ${gen} is not in the mesh window`);
      const raw = Buffer.from(match[2]!, "base64url");
      const iv = raw.subarray(0, IV_BYTES);
      const tag = raw.subarray(raw.length - TAG_BYTES);
      const ct = raw.subarray(IV_BYTES, raw.length - TAG_BYTES);
      try {
        const decipher = createDecipheriv("aes-256-gcm", Buffer.from(rootHex, "hex"), iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
        resp = { id: req.id, ok: true, output: { k: "hex", v: plain.toString("hex") } };
      } catch {
        resp = { id: req.id, ok: false, error: "KmsOperationError: wrapped blob integrity violation — tampered or foreign" };
        process.stdout.write(JSON.stringify(resp) + "\n");
        continue;
      }
    } else if (req.op === "encode_window") {
      const i = req.input as { roots: Record<string, string> };
      const roots: Record<string, string> = {};
      let current = 0;
      for (const [gen, hex] of Object.entries(i.roots)) {
        roots[gen] = Buffer.from(hex, "hex").toString("base64");
        if (Number(gen) > current) current = Number(gen);
      }
      resp = { id: req.id, ok: true, output: { k: "wire", v: JSON.stringify({ current_generation: current, roots }) } };
    } else {
      const i = req.input as { wire: string };
      const parsed = JSON.parse(i.wire);
      const roots: Record<string, string> = {};
      let current = 0;
      const src = parsed.roots ?? { [String(parsed.generation)]: parsed.root_material_b64 };
      for (const [gen, b64] of Object.entries(src as Record<string, string>)) {
        roots[gen] = Buffer.from(b64, "base64").toString("hex");
        if (Number(gen) > current) current = Number(gen);
      }
      resp = { id: req.id, ok: true, output: { k: "window", v: JSON.stringify({ current_generation: current, roots }) } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
