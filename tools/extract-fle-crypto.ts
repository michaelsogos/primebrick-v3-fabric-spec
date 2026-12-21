/**
 * extract-fle-crypto.ts — extraction of the fle-crypto golden surface.
 * Drives the REAL TS implementation (via the reference testee) and freezes
 * genuine seal outputs as open vectors; crafts the negative family by
 * tampering/thwarting real artifacts. The frozen wires are byte-exact
 * reference artifacts: any conforming implementation MUST open them to the
 * exact plaintext and MUST reject the negative family with the exact error
 * class. Run: bun tools/extract-fle-crypto.ts
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { createCipheriv, randomBytes } from "node:crypto";

const TESTEE = "harness/testees/ts/fle-crypto-testee.ts";
const OUT = "golden/fle-crypto/vectors.json";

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

// deterministic key material — byte-fixed so every implementation derives
// the same vectors; never random at extraction time.
const KEY_A = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const KEY_B = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
const SUBJECT_A = "018e4f2a-7c3b-7000-8000-0000000000aa";
const SUBJECT_B = "018e4f2a-7c3b-7000-8000-0000000000bb";

// the plaintext census — ASCII, multibyte unicode, the legitimate empty
// string (a sealable value by contract, never null), json-shaped content,
// and a long payload crossing cipher block boundaries many times.
const PLAINTEXTS: { tag: string; subject: string; key: string; plaintext: string }[] = [
  { tag: "ascii", subject: SUBJECT_A, key: KEY_A, plaintext: "hello world" },
  { tag: "unicode", subject: SUBJECT_A, key: KEY_A, plaintext: "cifratura àèéìòù — dati sensibili ✓ €" },
  { tag: "empty-string", subject: SUBJECT_A, key: KEY_A, plaintext: "" },
  { tag: "json-shaped", subject: SUBJECT_B, key: KEY_B, plaintext: "{\"cf\":\"RSSMRA80A01H501U\",\"note\":\"pii\"}" },
  { tag: "long-payload", subject: SUBJECT_B, key: KEY_B, plaintext: "x".repeat(1024) + "λ" },
  { tag: "second-subject", subject: SUBJECT_B, key: KEY_B, plaintext: "same plaintext different subject" },
];

async function main() {
  const sealReqs = PLAINTEXTS.map((p, i) => ({
    id: `s${i}`, op: "seal",
    input: { key_hex: p.key, subject: p.subject, plaintext: p.plaintext },
  }));
  const responses = await drive(sealReqs);

  const openFrozen: unknown[] = [];
  const wires: Record<string, string> = {};
  for (let i = 0; i < PLAINTEXTS.length; i++) {
    const p = PLAINTEXTS[i]!;
    const r = responses.get(`s${i}`);
    if (!r?.ok) throw new Error(`extraction seal failed for ${p.tag}: ${r?.error}`);
    const wire = r.output!.v;
    wires[p.tag] = wire;
    openFrozen.push({
      id: `open/${p.tag}`,
      key_hex: p.key,
      subject: p.subject,
      plaintext: p.plaintext,
      wire,
    });
  }

  // ── negative family — crafted from REAL artifacts, never invented ──────
  const neg: unknown[] = [];

  // 1. tampered ciphertext — flip one payload char of a real wire: GCM
  //    authentication must reject.
  const asciiWire = wires["ascii"]!;
  const payloadStart = asciiWire.lastIndexOf(":") + 1;
  const flipAt = payloadStart + 20;
  const orig = asciiWire[flipAt]!;
  const flipped = orig === "A" ? "B" : "A";
  const tampered = asciiWire.slice(0, flipAt) + flipped + asciiWire.slice(flipAt + 1);
  neg.push({
    id: "neg/tampered-ciphertext", op: "open", key_hex: KEY_A, wire: tampered,
    error: "FieldIntegrityViolationError",
  });

  // 2. transplanted subject — the exact payload of subject A re-enveloped
  //    under subject B: the AAD binding must self-defeat it.
  const payload = asciiWire.slice(payloadStart);
  neg.push({
    id: "neg/transplanted-subject", op: "open", key_hex: KEY_A,
    wire: `enc:v1:${SUBJECT_B}:${payload}`,
    error: "FieldIntegrityViolationError",
  });

  // 3. malformed envelope — grammar violation, never a crypto operation.
  neg.push({
    id: "neg/malformed-envelope", op: "open", key_hex: KEY_A,
    wire: "enc:v2:whatever:AAAA",
    error: "FieldCiphertextFormatError",
  });
  neg.push({
    id: "neg/no-enc-prefix", op: "open", key_hex: KEY_A,
    wire: "not-a-ciphertext-at-all",
    error: "FieldCiphertextFormatError",
  });

  // 4. short payload — grammatically valid, physically too short to carry
  //    iv+tag (12+16 bytes): format rejection, never a crypto crash.
  neg.push({
    id: "neg/short-payload", op: "open", key_hex: KEY_A,
    wire: `enc:v1:${SUBJECT_A}:AAAA`,
    error: "FieldCiphertextFormatError",
  });

  // 5. wrong key — the exact real wire opened under KEY_B.
  neg.push({
    id: "neg/wrong-key", op: "open", key_hex: KEY_B, wire: asciiWire,
    error: "FieldIntegrityViolationError",
  });

  // 6. seal-time constructive validations — subject carrying ':' breaks the
  //    frozen grammar by construction; a short DEK is never a key.
  neg.push({
    id: "neg/seal-subject-with-colon", op: "seal", key_hex: KEY_A,
    subject: "bad:subject", plaintext: "x",
    error: "FieldCiphertextFormatError",
  });
  neg.push({
    id: "neg/seal-empty-subject", op: "seal", key_hex: KEY_A,
    subject: "", plaintext: "x",
    error: "FieldCiphertextFormatError",
  });
  neg.push({
    id: "neg/sek-short-dek", op: "seal", key_hex: "0011223344556677",
    subject: SUBJECT_A, plaintext: "x",
    error: "FieldCiphertextFormatError",
  });

  const sealInterop = PLAINTEXTS.map((p) => ({
    id: `seal/${p.tag}`, key_hex: p.key, subject: p.subject, plaintext: p.plaintext,
  }));

  const golden = {
    surface: "fle-crypto",
    version: 1,
    generated_by: "tools/extract-fle-crypto.ts — REAL TS sealFieldValue outputs frozen at extraction time",
    crypto_contract: "AES-256-GCM, 32B DEK, 12B iv, 16B tag — payload = iv‖ct‖tag base64url; subject embedded AND GCM-AAD-bound",
    open_frozen: openFrozen,
    seal_interop: sealInterop,
    neg,
  };
  mkdirSync("golden/fle-crypto", { recursive: true });
  writeFileSync(OUT, JSON.stringify(golden, null, 1) + "\n");
  console.log(`extracted: ${openFrozen.length} open_frozen + ${sealInterop.length} seal_interop + ${neg.length} neg → ${OUT}`);

  // extraction self-check: the tampered wire MUST be rejected by the real
  // implementation — if it opens, the negative family is fabricated.
  const check = await drive([
    { id: "c1", op: "open", input: { key_hex: KEY_A, wire: tampered } },
    { id: "c2", op: "open", input: { key_hex: KEY_A, wire: `enc:v1:${SUBJECT_B}:${payload}` } },
  ]);
  for (const id of ["c1", "c2"]) {
    const r = check.get(id);
    if (r?.ok) throw new Error(`extraction self-check FAILED: ${id} tampered wire OPENED — negative family fabricated`);
  }
  console.log("extraction self-check: tampered/transplanted wires genuinely rejected by the reference");
}

await main();
