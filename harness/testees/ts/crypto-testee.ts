/**
 * crypto-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * reference crypto implementation. Per testee-protocol.md crypto ops:
 * derive/seal/open — execute and report, never judge.
 */
import { createCipheriv } from "node:crypto";
import * as readline from "node:readline";
import { openEnvelope } from "../../../../primebrick-v3-sdk/src/nats/message-envelope.ts";
import { deriveMessageKey } from "../../../../primebrick-v3-sdk/src/nats/message-key-provider.ts";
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
      const key = await deriveMessageKey(i.partA, i.partB, i.generation);
      resp = { id: req.id, ok: true, output: { k: "hex", v: Buffer.from(key).toString("hex") } };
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
      const opened = await openEnvelope(extJsonParse(i.wire) as never, resolver as never);
      resp = { id: req.id, ok: true, output: { k: "wire", v: extJsonStringify({ p: opened.payload ?? null, h: opened.headers }) } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
