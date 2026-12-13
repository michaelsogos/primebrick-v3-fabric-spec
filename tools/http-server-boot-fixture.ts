/**
 * http-server-boot-fixture — the ONE shared scenario-execution path for the
 * http-server boot behavioral contract. Used by BOTH the golden extractor
 * and the TS reference testee: divergence is condemned by construction.
 *
 * The measurement is REAL HTTP: each scenario boots the actual
 * createHttpServer on an OS-assigned loopback port, fires a real request
 * and captures status/content-type/parsed-body on the wire. The port never
 * appears in outcomes — volatile by construction, excluded by design.
 *
 * Scope honesty: positive signature verification is impossible here — valid
 * key material is the internal-trust seam. The invalid-signature scenario
 * initializes a fixture key provider so verification proceeds genuinely and
 * fails on the garbage signature — the honest negative path.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { HealthCheck } from "../../primebrick-v3-sdk/dist/http/health-check.js";
import { MessageKeyProvider, setMessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";

export const FIXTURE_SERVICE_URL = "http://fixture-service.local";
export const FIXTURE_SERVICE_NAME = "fixture-service";
export const FIXTURE_SERVICE_VERSION = "0.0.0-fixture";

let keyProviderReady = false;
async function ensureKeyProvider(): Promise<void> {
  if (keyProviderReady) return;
  const provider = new MessageKeyProvider(async () => ({
    generation: 1,
    generations: { "1": "FIXTURE-FAKE-parteB-http-server-boot-surface" },
  }));
  await provider.refresh();
  setMessageKeyProvider(provider);
  keyProviderReady = true;
}

export interface HttpScenarioInput {
  op_kind: "http_probe";
  server: {
    health?: "none" | "ok" | "failing";
    provenance?: "enforce" | "verify-if-present" | "off";
    exempt_paths?: string[];
    route_handler?: "none" | "echo" | "crash" | "auth-crash";
  };
  request: {
    method: string;
    path: string;
    headers?: Record<string, string>;
  };
}

function buildHealthCheck(variant: string): HealthCheck | undefined {
  if (variant === "none") return undefined;
  if (variant === "ok") {
    return new HealthCheck(
      { ping: async () => true },
      { nats: async () => ({ ok: true }) },
    );
  }
  // failing — db ok, custom check throws: captured as data, never a crash
  return new HealthCheck(
    { ping: async () => true },
    {
      nats: async () => {
        throw new Error("NATS connection is not alive");
      },
    },
  );
}

function buildRouteHandler(variant: string) {
  if (variant === "none") return undefined;
  if (variant === "echo") {
    return async (_req: unknown, res: any, _url: URL) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ reached: "echo-handler" }));
      return true;
    };
  }
  if (variant === "crash") {
    return async () => {
      throw new Error("fixture handler crash");
    };
  }
  if (variant === "auth-crash") {
    return async () => {
      const err = new Error("fixture forbidden action") as Error & { internal_code: string; status: number };
      err.internal_code = "RBAC_PERMISSION_DENIED";
      err.status = 403;
      err.name = "AuthError";
      throw err;
    };
  }
  throw new Error(`unknown route handler variant ${variant}`);
}

/** Execute ONE http-boot scenario: real server, real request, wire-truth
 *  capture. Every scenario is self-contained — boot, probe, close. */
export async function executeHttpScenario(input: HttpScenarioInput): Promise<unknown> {
  await ensureKeyProvider();

  const server = await createHttpServer({
    port: 0,
    serviceName: FIXTURE_SERVICE_NAME,
    serviceVersion: FIXTURE_SERVICE_VERSION,
    serviceUrl: FIXTURE_SERVICE_URL,
    healthCheck: buildHealthCheck(input.server.health ?? "none"),
    routeHandler: buildRouteHandler(input.server.route_handler ?? "none") as never,
    identityExemptPaths: (input.server.exempt_paths ?? []).map((p) => new RegExp(p)),
    internalProvenance: input.server.provenance ?? "off",
  });

  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}${input.request.path}`, {
        method: input.request.method,
        headers: input.request.headers ?? {},
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    const contentType = response.headers.get("content-type") ?? null;
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* non-json body — report raw text */
    }

    // Wire truth without reinterpretation: the body is captured through
    // plain JSON parsing — a bare wire integer stays a plain number, a
    // tagged-descriptor wire object stays a nested object, byte-faithful
    // in both languages by construction. No bigint tagging anywhere: the
    // ext-json canonical encoding emits small integers bare (verified
    // empirically against both encoders), so there is nothing to tag.
    return {
      kind: "returned",
      status: response.status,
      content_type: contentType,
      body,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

