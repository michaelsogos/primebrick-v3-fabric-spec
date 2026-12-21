/**
 * fle-mesh-crypto-testee (TS reference) — thin stdin/stdout adapter over the
 * REAL mesh custody crypto: InternalKmsProvider wrap/unwrap over a genuine
 * RedisMeshRootStore state holder (the store is a pure RAM view by design —
 * injecting root material into it IS the documented usage, never a double),
 * plus the mesh-payload window codec. Per testee-protocol.md: execute and
 * report, never judge.
 */
import * as readline from "node:readline";
import { InternalKmsProvider } from "../../../../primebrick-v3-sdk/src/kms/internal-kms-provider.ts";
import { RedisMeshRootStore } from "../../../../primebrick-v3-sdk/src/kms/redis-mesh-root-store.ts";
import { encodeMeshWindow, decodeMeshWindow } from "../../../../primebrick-v3-sdk/src/kms/mesh-payload.ts";

interface Req { id: string; op: "wrap" | "unwrap" | "encode_window" | "decode_window"; input: never }

function errShape(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

function meshWith(entries: Record<string, string>, sealed: boolean): RedisMeshRootStore {
  const store = new RedisMeshRootStore();
  for (const [gen, hex] of Object.entries(entries)) {
    store.adoptRoot(Number(gen), Buffer.from(hex, "hex"));
  }
  if (sealed) store.markAnchorSealed();
  return store;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op === "wrap") {
      const i = req.input as { roots: Record<string, string>; sealed: boolean; plaintext_hex: string };
      const provider = new InternalKmsProvider(meshWith(i.roots, i.sealed));
      const blob = await provider.wrap(new Uint8Array(Buffer.from(i.plaintext_hex, "hex")));
      resp = { id: req.id, ok: true, output: { k: "wire", v: blob } };
    } else if (req.op === "unwrap") {
      const i = req.input as { roots: Record<string, string>; sealed: boolean; wrapped: string };
      const provider = new InternalKmsProvider(meshWith(i.roots, i.sealed));
      const plain = await provider.unwrap(i.wrapped);
      resp = { id: req.id, ok: true, output: { k: "hex", v: Buffer.from(plain).toString("hex") } };
    } else if (req.op === "encode_window") {
      const i = req.input as { roots: Record<string, string> };
      const entries = new Map<number, Buffer>();
      for (const [gen, hex] of Object.entries(i.roots)) entries.set(Number(gen), Buffer.from(hex, "hex"));
      resp = { id: req.id, ok: true, output: { k: "wire", v: encodeMeshWindow(entries) } };
    } else {
      const i = req.input as { wire: string };
      const window = decodeMeshWindow(i.wire);
      const roots: Record<string, string> = {};
      let current = 0;
      for (const [gen, material] of window.entries()) {
        roots[String(gen)] = Buffer.from(material).toString("hex");
        if (gen > current) current = gen;
      }
      resp = { id: req.id, ok: true, output: { k: "window", v: JSON.stringify({ current_generation: current, roots }) } };
    }
  } catch (e) {
    resp = { id: req.id, ok: false, error: errShape(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
