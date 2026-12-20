/**
 * http-provenance-fixture — the ONE shared scenario-execution path for the
 * internal HTTP provenance behavioral contract (proof-of-possession signing
 * + sensitive-header sealing). Used by BOTH the golden extractor and the TS
 * reference testee: divergence is condemned by construction.
 *
 * The contract measured here: canonical-string construction, outbound
 * signing header shape, inbound verification ordering and error taxonomy,
 * sealed-blob open semantics, anti-replay nonce memory. PURE surface: no
 * broker, no network — key material is fixture-fake, injected through the
 * same setMessageKeyProvider hook the boot uses.
 *
 * KEY-INDEPENDENCE DOCTRINE: positive verify/open vectors are constructed
 * fixture-side with FIXED iv and INDEPENDENTLY derived keys (the contract's
 * documented derivation recomputed here, never reusing the units under
 * test). The implementation opens/verifies those exact bytes — if its
 * internal derivation drifted from the contract, verification fails and the
 * drift is condemned. Volatile randomness (random iv in seal, random nonce
 * in sign) never enters the golden: behavioral projections only.
 */
import { createHash, createHmac, createCipheriv } from "node:crypto";
import {
  buildCanonical,
  openSensitiveHeaders,
  signInternalRequest,
  verifyInternalRequest,
  resetHttpSigningForTest,
} from "../../primebrick-v3-sdk/dist/auth/http-signing.js";
import { isNonceReplay, resetNonceCacheForTest } from "../../primebrick-v3-sdk/dist/auth/nonce-cache.js";
import { MessageKeyProvider, setMessageKeyProvider, MESSAGE_KEY_PART_A } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";

/** fixture-fake key material — labeled fake by construction, never a real
 *  secret (fabric-crypto doctrine). Generations 1 and 2 so rotation-window
 *  cases exist. */
export const FIXTURE_PART_B_GEN1 = "FIXTURE-FAKE-parteB-http-provenance-gen1";
export const FIXTURE_PART_B_GEN2 = "FIXTURE-FAKE-parteB-http-provenance-gen2";

let wiringPromise: Promise<void> | null = null;

/** One-time process wiring: fixture key provider injected through the real
 *  boot hook. Idempotent — extractor and testee both call per scenario. */
export async function ensureProvenanceWiring(): Promise<void> {
  if (wiringPromise) return wiringPromise;
  wiringPromise = (async () => {
    const provider = new MessageKeyProvider(async () => ({
      generation: 2,
      generations: { "1": FIXTURE_PART_B_GEN1, "2": FIXTURE_PART_B_GEN2 },
    }));
    await provider.refresh();
    setMessageKeyProvider(provider);
  })();
  return wiringPromise;
}

// ── independent contract derivation — never the units under test ──────────

function independentMaterial(generation: number): Buffer {
  const partB = generation === 1 ? FIXTURE_PART_B_GEN1 : FIXTURE_PART_B_GEN2;
  // R.26 async ripple: the reference derivation went Web-Crypto async, but the
  // three-way pin must stay INDEPENDENT of the units under test anyway —
  // HMAC-SHA256 is byte-exact by algorithm definition, so node crypto here
  // reproduces the identical digest synchronously (utf8 key, same message
  // shape `${partB}:${generation}`) with zero dependency on the sdk units.
  return createHmac("sha256", MESSAGE_KEY_PART_A).update(`${partB}:${generation}`).digest();
}

function independentSealingKey(generation: number): Buffer {
  return createHmac("sha256", independentMaterial(generation)).update(`http-seal:${generation}`).digest();
}

function independentSigningKey(service: string, generation: number): Buffer {
  return createHmac("sha256", independentMaterial(generation)).update(`http-sign:${service}:${generation}`).digest();
}

function sha256hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Construct a sealed blob with FIXED iv — deterministic bytes, constructed
 *  once extraction-side and embedded in the golden input: every language
 *  opens the same wire bytes. */
export function sealWithFixedIv(headers: Record<string, string>, generation: number, ivHex: string): string {
  const key = independentSealingKey(generation);
  const iv = Buffer.from(ivHex, "hex");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  // ext-json of a plain string record IS plain json here (no bigint/date
  // members by construction of the input catalog) — the exact sealed frame.
  const plaintext = JSON.stringify(headers);
  const sealed = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${iv.toString("base64url")}.${sealed.toString("base64url")}`;
}

/** Compute the correct signature for a request shape — independent key
 *  derivation, manual canonical construction (the documented format). */
export function signFixture(opts: {
  service: string;
  generation: number;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body?: string;
  sealed: string;
}): string {
  const canonical = [
    opts.method.toUpperCase(),
    opts.path,
    opts.timestamp,
    opts.nonce,
    sha256hex(opts.body ?? ""),
    sha256hex(opts.sealed),
  ].join("\n");
  return createHmac("sha256", independentSigningKey(opts.service, opts.generation)).update(canonical).digest("hex");
}

export interface ProvenanceScenarioInput {
  op_kind: "canonical" | "sign" | "verify" | "open" | "nonce_memory";
  method?: string;
  path?: string;
  timestamp?: string;
  nonce?: string;
  body?: string;
  sealed?: string;
  service?: string;
  sensitive_headers?: Record<string, string>;
  headers?: Record<string, string>;
  nonce_replay?: boolean;
  now?: number;
  blob?: string;
  generation?: number;
  calls?: number;
  /** sign cases only: drop the key provider before signing — the fail-closed
   *  path — then restore it so later scenarios are unaffected. */
  drop_keys?: boolean;
}

function projectError(e: unknown): { error: string | null; error_code: string | null } {
  return {
    error: e instanceof Error ? e.message : String(e),
    error_code: (e as { internal_code?: string })?.internal_code ?? null,
  };
}

export async function executeProvenanceScenario(input: ProvenanceScenarioInput): Promise<unknown> {
  await ensureProvenanceWiring();

  if (input.op_kind === "canonical") {
    const canonical = await buildCanonical({
      method: input.method ?? "GET",
      path: input.path ?? "/",
      timestamp: input.timestamp ?? "0",
      nonce: input.nonce ?? "",
      body: input.body,
      sealed: input.sealed ?? "",
    });
    return { kind: "returned", canonical };
  }

  if (input.op_kind === "sign") {
    resetHttpSigningForTest();
    if (input.drop_keys) setMessageKeyProvider(null);
    try {
      const headers = await signInternalRequest({
        service: input.service ?? "spec",
        method: input.method ?? "GET",
        path: input.path ?? "/",
        body: input.body,
        sensitiveHeaders: input.sensitive_headers,
        nonce: input.nonce,
        timestamp: input.timestamp !== undefined ? Number(input.timestamp) : undefined,
      });
      const hasSensitive = input.sensitive_headers && Object.keys(input.sensitive_headers).length > 0;
      if (!hasSensitive) {
        return { kind: "returned", headers };
      }
      // volatile surface (random iv) — behavioral projection only: shape facts
      // + the roundtrip through the real verifier proves internal coherence.
      let roundtrip: unknown = null;
      try {
        const verified = await verifyInternalRequest({
          method: input.method ?? "GET",
          path: input.path ?? "/",
          body: input.body,
          getHeader: (n) => headers[n],
          now: Number(input.timestamp ?? "0"),
        });
        roundtrip = { service: verified.service, sensitive_headers: verified.sensitiveHeaders };
      } catch (e) {
        roundtrip = { verify_error: (e as Error).message };
      }
      return {
        kind: "returned",
        structural: {
          service: headers["x-pb-service"],
          keygen: headers["x-pb-keygen"],
          timestamp: headers["x-pb-timestamp"],
          nonce: headers["x-pb-nonce"],
          signature_length: (headers["x-pb-signature"] ?? "").length,
          sealed_present: typeof headers["x-pb-sealed"] === "string" && headers["x-pb-sealed"].includes("."),
        },
        roundtrip,
      };
    } catch (e) {
      return { kind: "returned", ...projectError(e) };
    } finally {
      if (input.drop_keys) {
        // restore the fixture material — later scenarios in this process sign again
        const provider = new MessageKeyProvider(async () => ({
          generation: 2,
          generations: { "1": FIXTURE_PART_B_GEN1, "2": FIXTURE_PART_B_GEN2 },
        }));
        await provider.refresh();
        setMessageKeyProvider(provider);
      }
    }
  }

  if (input.op_kind === "verify") {
    resetHttpSigningForTest();
    resetNonceCacheForTest();
    const headers = input.headers ?? {};
    try {
      const verified = await verifyInternalRequest({
        method: input.method ?? "GET",
        path: input.path ?? "/",
        body: input.body,
        getHeader: (n) => headers[n],
        isNonceReplay: async () => input.nonce_replay === true,
        now: input.now,
      });
      return { kind: "returned", service: verified.service, sensitive_headers: verified.sensitiveHeaders, error: null, error_code: null };
    } catch (e) {
      return { kind: "returned", service: null, sensitive_headers: null, ...projectError(e) };
    }
  }

  if (input.op_kind === "open") {
    resetHttpSigningForTest();
    try {
      const headers = await openSensitiveHeaders(input.blob ?? "", input.generation ?? 2);
      return { kind: "returned", headers, error: null, error_code: null };
    } catch (e) {
      return { kind: "returned", headers: null, ...projectError(e) };
    }
  }

  if (input.op_kind === "nonce_memory") {
    resetNonceCacheForTest();
    const results: boolean[] = [];
    for (let i = 0; i < (input.calls ?? 2); i++) {
      results.push(await isNonceReplay(input.service ?? "spec", input.nonce ?? "n"));
    }
    return { kind: "returned", results };
  }

  throw new Error(`unknown op_kind ${input.op_kind}`);
}
