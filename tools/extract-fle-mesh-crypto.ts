/**
 * extract-fle-mesh-crypto.ts — extraction of the fle-mesh-crypto golden
 * surface (W-FLE.2). Drives the REAL TS mesh custody implementation (via the
 * reference testee) and freezes genuine artifacts: wrapped blobs produced by
 * the real provider, window codec outputs, and the negative family crafted
 * from real artifacts. Run: bun tools/extract-fle-mesh-crypto.ts
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const TESTEE = "harness/testees/ts/fle-mesh-crypto-testee.ts";
const OUT = "golden/fle-mesh-crypto/vectors.json";

interface Resp { id: string; ok: boolean; output?: { k: string; v: string }; error?: string }

async function drive(requests: { id: string; op: string; input: unknown }[]): Promise<Map<string, Resp>> {
  const proc = spawn("bun", [TESTEE], { stdio: ["pipe", "pipe", "inherit"] });
  const responses = new Map<string, Resp>();
  let buffer = "";
  proc.stdout!.setEncoding("utf8");
  proc.stdout!.on("data", (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      responses.set((JSON.parse(line) as Resp).id, JSON.parse(line) as Resp);
    }
  });
  for (const req of requests) proc.stdin!.write(JSON.stringify(req) + "\n");
  proc.stdin!.end();
  await new Promise<void>((resolve) => proc.on("close", () => resolve()));
  return responses;
}

// deterministic key material — extraction must be replayable byte-exact
const ROOT_G1 = "aa0112233445566778899aabbccddeeff00112233445566778899aabbccddeef";
const ROOT_G2 = "bb0112233445566778899aabbccddeeff00112233445566778899aabbccddeef";
const ROOT_G3 = "cc0112233445566778899aabbccddeeff00112233445566778899aabbccddeef";
// a DEK is 32 bytes of key material — the plaintext that custody wraps
const DEK_A = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEK_B = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

async function main() {
  const requests: { id: string; op: string; input: unknown }[] = [];

  // frozen wraps — single-generation window, sealed anchor (the only legal
  // write state): real provider output frozen as unwrap vectors.
  const wrapCases = [
    { tag: "gen1-dek-a", roots: { "1": ROOT_G1 }, dek: DEK_A },
    { tag: "gen2-dek-a", roots: { "2": ROOT_G2 }, dek: DEK_A },
    { tag: "gen2-dek-b", roots: { "2": ROOT_G2 }, dek: DEK_B },
    // multi-generation window — the wrap uses the CURRENT (highest) one
    { tag: "window-123-current3", roots: { "1": ROOT_G1, "2": ROOT_G2, "3": ROOT_G3 }, dek: DEK_A },
  ];
  for (const [i, c] of wrapCases.entries()) {
    requests.push({ id: `w${i}`, op: "wrap", input: { roots: c.roots, sealed: true, plaintext_hex: c.dek } });
  }
  // window codec — canonical multi-generation encode
  requests.push({ id: "enc-win", op: "encode_window", input: { roots: { "1": ROOT_G1, "2": ROOT_G2, "10": ROOT_G3 } } });

  const responses = await drive(requests);

  const unwrapFrozen: unknown[] = [];
  const blobs: Record<string, string> = {};
  for (const [i, c] of wrapCases.entries()) {
    const r = responses.get(`w${i}`);
    if (!r?.ok) throw new Error(`extraction wrap failed for ${c.tag}: ${r?.error}`);
    const blob = r.output!.v;
    blobs[c.tag] = blob;
    unwrapFrozen.push({
      id: `unwrap/${c.tag}`,
      roots: c.roots,
      sealed: true,
      wrapped: blob,
      plaintext_hex: c.dek,
    });
  }
  const encWin = responses.get("enc-win");
  if (!encWin?.ok) throw new Error(`extraction encode_window failed: ${encWin?.error}`);
  const canonicalWindowWire = encWin.output!.v;

  // wrap_interop — the testee wraps, the harness oracle (real TS) judges.
  const wrapInterop = wrapCases.map((c) => ({
    id: `wrap/${c.tag}`, roots: c.roots, plaintext_hex: c.dek,
  }));

  // window codec vectors — canonical round-trip + legacy tolerance.
  const windowCodec = [
    {
      id: "window/canonical-3gen",
      wire: canonicalWindowWire,
      expect: { current_generation: 10, roots: { "1": ROOT_G1, "2": ROOT_G2, "10": ROOT_G3 } },
    },
    {
      // legacy single-generation shape — readers MUST tolerate it as a
      // one-entry window (the rendezvous outlives any single deploy).
      id: "window/legacy-single",
      wire: JSON.stringify({ generation: 4, root_material_b64: Buffer.from(ROOT_G2, "hex").toString("base64") }),
      expect: { current_generation: 4, roots: { "4": ROOT_G2 } },
    },
  ];

  // ── negative family — crafted from REAL artifacts ──────────────────────
  const neg: unknown[] = [];

  // 1. tampered wrapped blob — flip one payload char: GCM rejects.
  const blob = blobs["gen1-dek-a"]!;
  const flipAt = blob.length - 6;
  const orig = blob[flipAt]!;
  const tampered = blob.slice(0, flipAt) + (orig === "A" ? "B" : "A") + blob.slice(flipAt + 1);
  neg.push({
    id: "neg/tampered-blob", op: "unwrap",
    roots: { "1": ROOT_G1 }, sealed: true, wrapped: tampered,
    error: "KmsOperationError",
  });

  // 2. generation absent from window — the blob is unopenable BY DESIGN.
  neg.push({
    id: "neg/generation-not-in-window", op: "unwrap",
    roots: { "2": ROOT_G2 }, sealed: true, wrapped: blob,
    error: "KmsOperationError",
  });

  // 3. malformed blob grammar.
  neg.push({
    id: "neg/malformed-blob", op: "unwrap",
    roots: { "1": ROOT_G1 }, sealed: true, wrapped: "wrapped:v2:1:AAAA",
    error: "WrappedBlobFormatError",
  });
  neg.push({
    id: "neg/blob-zero-generation", op: "unwrap",
    roots: { "1": ROOT_G1 }, sealed: true, wrapped: "wrapped:v1:0:AAAA",
    error: "WrappedBlobFormatError",
  });

  // 4. unsealed anchor — wrap is fail-closed (F11.3), even with the root
  //    present: ciphertext birth requires the complete durability chain.
  neg.push({
    id: "neg/wrap-unsealed-anchor", op: "wrap",
    roots: { "1": ROOT_G1 }, sealed: false, plaintext_hex: DEK_A,
    error: "FleCustodyUnsealedError",
  });

  // 5. no root in mesh at all — pre-genesis: even unwrap refuses.
  neg.push({
    id: "neg/no-root-in-mesh", op: "unwrap",
    roots: {}, sealed: false, wrapped: blob,
    error: "FleCustodyUnsealedError",
  });

  // 6. unwrap is NOT gated on the anchor — ratified asymmetry: reads of
  //    existing ciphertext with live keys violate no durability law.
  //    (positive case living in the negative family file for shape reuse)
  unwrapFrozen.push({
    id: "unwrap/unsealed-anchor-still-reads",
    roots: { "1": ROOT_G1 }, sealed: false,
    wrapped: blob, plaintext_hex: DEK_A,
  });

  const golden = {
    surface: "fle-mesh-crypto",
    version: 1,
    generated_by: "tools/extract-fle-mesh-crypto.ts — REAL TS InternalKmsProvider artifacts frozen at extraction time",
    crypto_contract: "AES-256-GCM no-AAD — wrapped:v1:<gen>:<base64url(iv‖ct‖tag)>; mesh window ext-json canonical {current_generation, roots{gen:base64-standard}} + legacy tolerance",
    unwrap_frozen: unwrapFrozen,
    wrap_interop: wrapInterop,
    window_codec: windowCodec,
    neg,
  };
  mkdirSync("golden/fle-mesh-crypto", { recursive: true });
  writeFileSync(OUT, JSON.stringify(golden, null, 1) + "\n");
  console.log(`extracted: ${unwrapFrozen.length} unwrap_frozen + ${wrapInterop.length} wrap_interop + ${windowCodec.length} window_codec + ${neg.length} neg → ${OUT}`);

  // extraction self-check — the tampered blob MUST be rejected by the real
  // implementation; if it opens, the negative family is fabricated.
  const check = await drive([
    { id: "c1", op: "unwrap", input: { roots: { "1": ROOT_G1 }, sealed: true, wrapped: tampered } },
  ]);
  if (check.get("c1")?.ok) throw new Error("extraction self-check FAILED: tampered blob OPENED — negative family fabricated");
  console.log("extraction self-check: tampered blob genuinely rejected by the reference");
}

await main();
