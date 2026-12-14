/**
 * route-auth-rbac-fixture — the ONE shared scenario-execution path for the
 * route user-auth+RBAC chain contract. Used by BOTH the golden extractor
 * and the TS reference testee: divergence condemned by construction.
 *
 * The measurement is REAL HTTP: user routes on the actual makeRpcRouter,
 * identity headers produced by the REAL serializer (round-trip through the
 * W8-measured units), the auth-config cache initialized with the fixture
 * port — exactly as boot step 4 does. Offline surface: gateway-resolved
 * mode needs no broker.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/auth-config-cache.js";
import { serializeAuthUserToHeaders } from "../../primebrick-v3-sdk/dist/auth/auth-user-serializer.js";
import { projectUser } from "./auth-gateway-identity-fixture.js";

export const FIXTURE_AUTH_CONFIG = { mode: "GATEWAY", gateway: { headers: {} } };

let authReady = false;
async function ensureAuthConfig(): Promise<void> {
  if (authReady) return;
  initAuthConfig({ load: async () => FIXTURE_AUTH_CONFIG } as never);
  await loadAuthConfig();
  authReady = true;
}

const stubTrafficPort = {
  consume: async () => ({ allowed: true, retry_after_sec: 0 }),
  reward: async () => undefined,
};

export function fixtureUser(overrides: Record<string, unknown>): any {
  return {
    id: "u-fixture-1",
    idp_code: "loc",
    email: "fixture@example.com",
    name: "Fixture User",
    roles: ["user"],
    permissions: new Set((overrides.permissions as string[]) ?? []),
    isAdmin: overrides.isAdmin === true,
    isSystem: overrides.isSystem === true,
    idp_org: "org-1",
    idp_username: "fixture.user",
  };
}

export interface ChainScenarioInput {
  op_kind: "http_probe";
  probe: { method: string; path: string };
  identity?: { present: boolean; permissions?: string[]; isAdmin?: boolean; isSystem?: boolean };
}

function buildRouter() {
  return makeRpcRouter(
    [
      {
        method: "GET",
        path: "/api/v1/secure/profile",
        auth: "user",
        permissions: ["customer.read"],
        handler: async (ctx) => ({ user: projectUser(ctx.user) }),
      },
      {
        method: "GET",
        path: "/api/v1/secure/multi-all",
        auth: "user",
        permissions: ["customer.read", "customer.write"],
        rbacMode: "all",
        handler: async (ctx) => ({ user: projectUser(ctx.user) }),
      },
      {
        method: "GET",
        path: "/api/v1/secure/any-of",
        auth: "user",
        permissions: ["customer.read", "customer.write"],
        handler: async (ctx) => ({ user: projectUser(ctx.user) }),
      },
      {
        method: "GET",
        path: "/api/v1/secure/authed",
        auth: "user",
        permissions: ["_authenticated_user"],
        handler: async (ctx) => ({ user: projectUser(ctx.user) }),
      },
    ],
    { trafficPort: stubTrafficPort as never },
  );
}

export async function executeChainScenario(input: ChainScenarioInput): Promise<unknown> {
  await ensureAuthConfig();
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildRouter() as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const headers: Record<string, string> = {};
    if (input.identity?.present) {
      Object.assign(headers, serializeAuthUserToHeaders(fixtureUser(input.identity), FIXTURE_AUTH_CONFIG));
    }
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
