/**
 * extract-http-provenance — golden extraction of the internal HTTP
 * provenance behavioral contract from the TypeScript reference
 * implementation. Pure surface: fixture inputs, fixture-fake key material,
 * deterministic offline extraction. Never hand-edited output.
 *
 * Positive verify/open inputs are CONSTRUCTED here with fixed iv and the
 * fixture's independent derivation, then embedded in the golden input — the
 * same wire bytes every language must open/verify byte-exactly.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeProvenanceScenario, sealWithFixedIv, signFixture, type ProvenanceScenarioInput } from "./http-provenance-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const FIXED_IV_GEN2 = "000102030405060708090a0b";
const FIXED_IV_GEN1 = "101112131415161718191a1b";
const TS = "1735000000000";
const NOW = 1735000000000;
const NONCE = "01234567-89ab-4def-8123-456789abcdef";
const SERVICE = "backend";
const PATH = "/api/v1/entities/test_item/list?page=1&page_size=1";

const USER_HEADERS = {
  "x-user-id": "b3f7c2a1-1111-4a2b-9c3d-000000000042",
  "x-user-email": "alice.rossi@example.com",
  "x-user-roles": "admin,crm-manager",
  "x-user-is-admin": "true",
  "x-user-is-system": "false",
};

const SEALED_GEN2 = sealWithFixedIv(USER_HEADERS, 2, FIXED_IV_GEN2);
const SEALED_GEN1 = sealWithFixedIv(USER_HEADERS, 1, FIXED_IV_GEN1);

/** Build the correctly-signed x-pb-* header set for a request shape. */
function signedHeaders(opts: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body?: string;
  sealed?: string;
  generation?: number;
  service?: string;
  tamper_signature?: boolean;
  keygen_override?: string;
}): Record<string, string> {
  const generation = opts.generation ?? 2;
  const service = opts.service ?? SERVICE;
  const sealed = opts.sealed ?? "";
  let signature = signFixture({
    service,
    generation,
    method: opts.method,
    path: opts.path,
    timestamp: opts.timestamp,
    nonce: opts.nonce,
    body: opts.body,
    sealed,
  });
  if (opts.tamper_signature) signature = signature.replace(/^../, "ff");
  const headers: Record<string, string> = {
    "x-pb-service": service,
    "x-pb-keygen": opts.keygen_override ?? String(generation),
    "x-pb-timestamp": opts.timestamp,
    "x-pb-nonce": opts.nonce,
    "x-pb-signature": signature,
  };
  if (sealed) headers["x-pb-sealed"] = sealed;
  return headers;
}

/** A blob well-formed in shape but corrupted in payload — valid base64url,
 *  GCM authentication must fail. */
function tamperBlob(blob: string): string {
  const dot = blob.indexOf(".");
  const iv = blob.slice(0, dot);
  const sealed = blob.slice(dot + 1);
  // flip the first payload character — different byte, same alphabet/length
  const flipped = (sealed[0] === "A" ? "B" : "A") + sealed.slice(1);
  return `${iv}.${flipped}`;
}

const MALFORMED_BLOB = "no-dot-inside-this-string";
const TAMPERED_BLOB = tamperBlob(SEALED_GEN2);

const CATALOG: Array<{ id: string; input: ProvenanceScenarioInput }> = [
  // ── canonical construction — byte-exact pins ──
  {
    id: "canonical/get-no-body-no-sealed",
    input: { op_kind: "canonical", method: "GET", path: PATH, timestamp: TS, nonce: NONCE, sealed: "" },
  },
  {
    id: "canonical/post-with-body-and-sealed",
    input: { op_kind: "canonical", method: "POST", path: "/api/v1/actions/test-echo", timestamp: TS, nonce: NONCE, body: '{"a":1}', sealed: SEALED_GEN2 },
  },
  {
    id: "canonical/method-lowercase-uppercased",
    input: { op_kind: "canonical", method: "post", path: "/x", timestamp: TS, nonce: NONCE, body: "b", sealed: "s" },
  },
  {
    id: "canonical/empty-body-hashes-like-absent",
    input: { op_kind: "canonical", method: "GET", path: "/x", timestamp: TS, nonce: NONCE, body: "", sealed: "" },
  },

  // ── sign — deterministic byte-exact + behavioral volatile ──
  {
    id: "sign/get-no-sensitive-byte-exact",
    input: { op_kind: "sign", service: SERVICE, method: "GET", path: PATH, nonce: NONCE, timestamp: TS },
  },
  {
    id: "sign/post-no-sensitive-with-body",
    input: { op_kind: "sign", service: SERVICE, method: "POST", path: "/api/v1/actions/test-echo", body: '{"echo":true}', nonce: NONCE, timestamp: TS },
  },
  {
    id: "sign/with-sensitive-behavioral-roundtrip",
    input: { op_kind: "sign", service: SERVICE, method: "GET", path: PATH, sensitive_headers: USER_HEADERS, nonce: NONCE, timestamp: TS },
  },
  {
    id: "sign/no-key-material-fail-closed",
    input: { op_kind: "sign", service: SERVICE, method: "GET", path: PATH, nonce: NONCE, timestamp: TS, drop_keys: true },
  },

  // ── open — fixed-iv deterministic vectors + rejection taxonomy ──
  {
    id: "open/valid-fixed-iv-gen2",
    input: { op_kind: "open", blob: SEALED_GEN2, generation: 2 },
  },
  {
    id: "open/valid-gen1-rotation-window",
    input: { op_kind: "open", blob: SEALED_GEN1, generation: 1 },
  },
  {
    id: "open/malformed-no-dot",
    input: { op_kind: "open", blob: MALFORMED_BLOB, generation: 2 },
  },
  {
    id: "open/tampered-ciphertext",
    input: { op_kind: "open", blob: TAMPERED_BLOB, generation: 2 },
  },
  {
    id: "open/unknown-generation",
    input: { op_kind: "open", blob: SEALED_GEN2, generation: 99 },
  },

  // ── verify — acceptance + ordering taxonomy ──
  {
    id: "verify/valid-full-accept",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, sealed: SEALED_GEN2 }),
      now: NOW,
    },
  },
  {
    id: "verify/valid-no-sealed-empty-sensitive",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE }),
      now: NOW,
    },
  },
  {
    id: "verify/missing-headers",
    input: { op_kind: "verify", method: "GET", path: PATH, headers: {}, now: NOW },
  },
  {
    id: "verify/stale-timestamp",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: String(NOW - 31_000), nonce: NONCE }),
      now: NOW,
    },
  },
  {
    id: "verify/replay-write-rejected",
    input: {
      op_kind: "verify",
      method: "POST",
      path: "/api/v1/actions/test-echo",
      body: '{"echo":true}',
      headers: signedHeaders({ method: "POST", path: "/api/v1/actions/test-echo", timestamp: TS, nonce: NONCE, body: '{"echo":true}' }),
      nonce_replay: true,
      now: NOW,
    },
  },
  {
    id: "verify/replay-get-never-consulted",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE }),
      nonce_replay: true,
      now: NOW,
    },
  },
  {
    id: "verify/signature-mismatch",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, tamper_signature: true }),
      now: NOW,
    },
  },
  {
    id: "verify/malformed-keygen",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, keygen_override: "abc" }),
      now: NOW,
    },
  },
  {
    id: "verify/unknown-generation",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, keygen_override: "99" }),
      now: NOW,
    },
  },
  {
    id: "verify/sealed-malformed-through-chain",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, sealed: MALFORMED_BLOB }),
      now: NOW,
    },
  },
  {
    id: "verify/sealed-tampered-through-chain",
    input: {
      op_kind: "verify",
      method: "GET",
      path: PATH,
      headers: signedHeaders({ method: "GET", path: PATH, timestamp: TS, nonce: NONCE, sealed: TAMPERED_BLOB }),
      now: NOW,
    },
  },

  // ── nonce memory — anti-replay unit semantics ──
  {
    id: "nonce/first-false-repeat-true",
    input: { op_kind: "nonce_memory", service: SERVICE, nonce: "nonce-alpha", calls: 3 },
  },
];

const cases = [];
for (const c of CATALOG) {
  const outcome = maskWriteVolatileDeep(await executeProvenanceScenario(c.input));
  cases.push({ id: c.id, input: c.input, outcome });
  console.log(`extracted ${c.id}`);
}

mkdirSync("golden/http-provenance", { recursive: true });
writeFileSync(
  "golden/http-provenance/vectors.json",
  JSON.stringify(
    {
      surface: "http-provenance",
      version: 1,
      generated_by: "tools/extract-http-provenance.ts — real signing/verification/sealing units on fixture inputs with fixture-fake keys, never hand-edited",
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`golden/http-provenance/vectors.json — ${cases.length} cases`);
process.exit(0);
