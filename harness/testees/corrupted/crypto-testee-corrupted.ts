/**
 * crypto-testee-corrupted — negative-proof testee (never shipped as reference).
 * Derivation uses plain SHA-256 instead of HMAC-SHA256 keyed with partA — the
 * classic naive-port mistake. Everything else is correct, so the harness
 * verdicts isolate the derivation corruption as wrong key bytes.
 */
import { createCipheriv, createHash } from "node:crypto";
import * as readline from "node:readline";
import { openEnvelope } from "../../../../primebrick-v3-sdk/src/nats/message-envelope.ts";
import { extJsonParse, extJsonStringify } from "../../../../primebrick-v3-core/src/ext-json.ts";

interface Req { id: string; op: "derive" | "seal" | "open"; input: never }

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "derive") {
      const i = req.input as { partA: string; partB: string; generation: number };
      // CORRUPTION: plain sha256 of the concatenation — not HMAC-SHA256(partA, …)
      const key = createHash("sha256").update(`${i.partB}:${i.generation}`).digest();
      resp = { id: req.id, ok: true, output: { k: "hex", v: key.toString("hex") } };
    } else if (req.op === "seal") {
      const i = req.input as { key_hex: string; iv_hex: string; generation: number; plaintext: string };
      const key = Buffer.from(i.key_hex, "hex");
      const iv = Buffer.from(i.iv_hex, "hex");
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(i.plaintext, "utf8"), cipher.final()]);
      const sealed = Buffer.concat([ciphertext, cipher.getAuthTag()]);
      const wire = extJsonStringify({
        enc: 1, gen: i.generation,
        iv: iv.toString("base64url"), data: sealed.toString("base64url"),
      });
      resp = { id: req.id, ok: true, output: { k: "wire", v: wire } };
    } else {
      const i = req.input as { wire: string; keys: Record<string, string> };
      const resolver = (g: number | bigint) => {
        const hex = i.keys[String(g)];
        return hex ? Buffer.from(hex, "hex") : null;
      };
      const opened = openEnvelope(extJsonParse(i.wire) as never, resolver as never);
      resp = { id: req.id, ok: true, output: { k: "wire", v: extJsonStringify({ p: opened.payload ?? null, h: opened.headers }) } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
