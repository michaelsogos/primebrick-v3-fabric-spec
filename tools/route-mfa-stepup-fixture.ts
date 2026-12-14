/**
 * route-mfa-stepup-fixture — the ONE shared scenario-execution path for the
 * route MFA step-up contract. Used by BOTH the golden extractor and the TS
 * reference testee: divergence condemned by construction.
 *
 * REAL HTTP on the actual makeRpcRouter; identity headers via the real
 * serializer (W8-measured); the consume port is fixture-injected — the
 * single-use enforcement lives in the BE (service lane), what is measured
 * here is the chain's exact reaction to port outcomes.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/auth-config-cache.js";
import { serializeAuthUserToHeaders } from "../../primebrick-v3-sdk/dist/auth/auth-user-serializer.js";
import { projectUser } from "./auth-gateway-identity-fixture.js";
import { FIXTURE_AUTH_CONFIG, fixtureUser } from "./route-auth-rbac-fixture.js";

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

export interface MfaScenarioInput {
  op_kind: "http_probe";
  probe: { method: string; path: string };
  identity?: { present: boolean; permissions?: string[] };
  token?: string;
  consume_outcome?: { kind: "ok-self" | "ok-other" | "reject" | "throw"; code?: string };
}

function fixtureConsume(outcome: MfaScenarioInput["consume_outcome"]) {
  return async (_token: string, _action: string, _target: string) => {
    switch (outcome?.kind ?? "ok-self") {
      case "ok-self":
        return { ok: true as const, user_uuid: "u-fixture-1" };
      case "ok-other":
        return { ok: true as const, user_uuid: "u-someone-else" };
      case "reject":
        return { ok: false as const, code: outcome?.code ?? "MFA_TOKEN_EXPIRED" };
      case "throw":
        throw new Error("connection refused");
    }
  };
}

function buildRouter(outcome: MfaScenarioInput["consume_outcome"]) {
  const handler = async (ctx: never) => ({ user: projectUser((ctx as { user: never }).user) });
  return makeRpcRouter(
    [
      {
        method: "DELETE",
        path: "/api/v1/ai/foo/:uuid",
        auth: "user",
        permissions: ["ai.foo.delete.single"],
        mfa: { action: "delete", target_resource: "ai_foo" },
        handler: handler as never,
      },
      {
        method: "PUT",
        path: "/api/v1/ai/bar/:uuid",
        auth: "user",
        permissions: ["ai.bar.update.single"],
        mfa: { action: "update", target_resource: "ai_bar" },
        handler: handler as never,
      },
    ],
    { trafficPort: stubTrafficPort as never, mfaConsume: fixtureConsume(outcome) as never },
  );
}

export async function executeMfaScenario(input: MfaScenarioInput): Promise<unknown> {
  await ensureAuthConfig();
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildRouter(input.consume_outcome) as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const headers: Record<string, string> = {};
    if (input.identity?.present) {
      Object.assign(headers, serializeAuthUserToHeaders(fixtureUser(input.identity), FIXTURE_AUTH_CONFIG));
    }
    if (input.token !== undefined) headers["x-mfa-action-authorization"] = input.token;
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
