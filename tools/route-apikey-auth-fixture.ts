/**
 * route-apikey-auth-fixture — the ONE shared scenario-execution path for the
 * route api_key auth contract. Used by BOTH the golden extractor and the TS
 * reference testee: divergence condemned by construction.
 *
 * The measurement is REAL HTTP: api_key routes on the actual makeRpcRouter,
 * the key table fixture-injected through the real ApiKeyPort interface —
 * offline surface, no broker. Fixture keys are fake by construction.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { hashApiKey } from "../../primebrick-v3-sdk/dist/auth/api-key-hash.js";
import { projectUser } from "./auth-gateway-identity-fixture.js";

const stubTrafficPort = {
  consume: async () => ({ allowed: true, retry_after_sec: 0 }),
  reward: async () => undefined,
};

/** Fixture key table — plaintexts are FIXTURE-FAKE, never real material. */
const KEY_TABLE: Record<string, { name: string; permissions: string[]; is_system: boolean; is_active: boolean; expires_at: Date | null }> = {
  "pbk_fixture_valid": { name: "fixture-valid", permissions: ["customer.read"], is_system: false, is_active: true, expires_at: null },
  "pbk_fixture_inactive": { name: "fixture-inactive", permissions: ["customer.read"], is_system: false, is_active: false, expires_at: null },
  "pbk_fixture_expired": { name: "fixture-expired", permissions: ["customer.read"], is_system: false, is_active: true, expires_at: new Date("2020-01-01T00:00:00Z") },
  "pbk_fixture_system": { name: "fixture-system", permissions: [], is_system: true, is_active: true, expires_at: null },
  "pbk_fixture_noperm": { name: "fixture-noperm", permissions: [], is_system: false, is_active: true, expires_at: null },
};

async function fixtureApiKeyPort() {
  const byHash = new Map<string, { uuid: string; name: string; permissions: string[]; is_system: boolean; is_active: boolean; expires_at: Date | null }>();
  for (const [plaintext, rec] of Object.entries(KEY_TABLE)) {
    byHash.set(await hashApiKey(plaintext), { uuid: `uuid-${rec.name}`, ...rec });
  }
  return {
    findByHash: async (hash: string) => byHash.get(hash) ?? null,
  };
}

export interface ApiKeyScenarioInput {
  op_kind: "http_probe";
  probe: { method: string; path: string };
  authorization?: string;
  /** "null" simulates the lazy port resolving to nothing — runtime 500 path. */
  port_mode?: "normal" | "null";
}

async function buildRouter(portMode: "normal" | "null") {
  return makeRpcRouter(
    [
      {
        method: "GET",
        path: "/api/v1/s2s/data",
        auth: "api_key",
        permissions: ["customer.read"],
        handler: async (ctx) => ({ user: projectUser(ctx.user) }),
      },
    ],
    {
      trafficPort: stubTrafficPort as never,
      apiKeyPort: portMode === "null" ? (() => null) as never : ((await fixtureApiKeyPort()) as never),
    },
  );
}

export async function executeApiKeyScenario(input: ApiKeyScenarioInput): Promise<unknown> {
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: (await buildRouter(input.port_mode ?? "normal")) as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const headers: Record<string, string> = {};
    if (input.authorization !== undefined) headers.authorization = input.authorization;
    const response = await fetch(`http://127.0.0.1:${port}${input.probe.path}`, {
      method: input.probe.method,
      headers,
    });
    const contentType = response.headers.get("content-type") ?? null;
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* non-json body — report raw text */
    }
    return { kind: "returned", status: response.status, content_type: contentType, body };
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      setTimeout(resolve, 3000).unref();
    });
  }
}
