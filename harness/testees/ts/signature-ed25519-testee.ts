/**
 * signature-ed25519-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL reference implementation primebrick-v3-sdk crypto/ed25519-web.
 * Per testee-protocol.md: execute and report, never judge.
 * Ops: derive-public / sign / verify / fingerprint — hex transport.
 */
import * as readline from "node:readline";
import {
  ed25519PublicFromSeed, ed25519Sign, ed25519Verify, ed25519FingerprintHex,
} from "../../../../primebrick-v3-sdk/src/crypto/ed25519-web.ts";

interface Req { id: string; op: "derive-public" | "sign" | "verify" | "fingerprint"; input: never }

const unhex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "derive-public") {
      const i = req.input as { seed_hex: string };
      const pub = await ed25519PublicFromSeed(unhex(i.seed_hex));
      resp = { id: req.id, ok: true, output: { k: "hex", v: hex(pub) } };
    } else if (req.op === "sign") {
      const i = req.input as { seed_hex: string; message_hex: string };
      const sig = await ed25519Sign(unhex(i.seed_hex), unhex(i.message_hex));
      resp = { id: req.id, ok: true, output: { k: "hex", v: hex(sig) } };
    } else if (req.op === "verify") {
      const i = req.input as { pub_hex: string; message_hex: string; sig_hex: string };
      const ok = await ed25519Verify(unhex(i.pub_hex), unhex(i.message_hex), unhex(i.sig_hex));
      resp = { id: req.id, ok: true, output: { k: "bool", v: ok } };
    } else if (req.op === "fingerprint") {
      const i = req.input as { pub_hex: string };
      const fp = await ed25519FingerprintHex(unhex(i.pub_hex));
      resp = { id: req.id, ok: true, output: { k: "string", v: fp } };
    } else {
      resp = { id: req.id, ok: false, error: `unknown op ${req.op}` };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
