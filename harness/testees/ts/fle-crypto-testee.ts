/**
 * fle-crypto-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * FLE implementation: sealFieldValue/openFieldValue from dal-pg field-seal.
 * Per testee-protocol.md: execute and report, never judge. Errors are
 * reported as "<ClassName>: <message>" — the TS String(err) shape — so the
 * harness can judge error-class parity across languages.
 */
import * as readline from "node:readline";
import { sealFieldValue, openFieldValue } from "../../../../primebrick-dal-v3/src/crypto/field-seal.ts";

interface Req { id: string; op: "seal" | "open"; input: never }

function errShape(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "seal") {
      const i = req.input as { key_hex: string; subject: string; plaintext: string };
      const dek = new Uint8Array(Buffer.from(i.key_hex, "hex"));
      const wire = sealFieldValue(dek, i.subject, i.plaintext);
      resp = { id: req.id, ok: true, output: { k: "wire", v: wire } };
    } else {
      const i = req.input as { key_hex: string; wire: string };
      const dek = new Uint8Array(Buffer.from(i.key_hex, "hex"));
      const plaintext = openFieldValue(dek, i.wire);
      resp = { id: req.id, ok: true, output: { k: "text", v: plaintext } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: errShape(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
