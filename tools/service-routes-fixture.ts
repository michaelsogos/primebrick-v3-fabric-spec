/**
 * service-routes-fixture — ONE shared scenario execution path for the
 * boot-level composition contract. Real makeServiceRoutes, real HTTP server,
 * real openapi.json/meta/custom-op responses. Used by extractor and TS testee.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeServiceRoutes } from "../../primebrick-v3-sdk/dist/http/service-routes.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/auth-config-cache.js";
import { serializeAuthUserToHeaders } from "../../primebrick-v3-sdk/dist/auth/auth-user-serializer.js";

const FIXTURE_AUTH_CONFIG = { mode: "GATEWAY", gateway: { headers: {} } };
let authReady = false;
async function ensureAuthConfig(): Promise<void> {
  if (authReady) return;
  initAuthConfig({ load: async () => FIXTURE_AUTH_CONFIG } as never);
  await loadAuthConfig();
  authReady = true;
}
function fixtureAdmin(): any {
  return { id: "u-admin-1", idp_code: "loc", email: "admin@example.com", name: "Fixture Admin", roles: ["admin"], permissions: new Set<string>(), isAdmin: true, isSystem: false, idp_org: "org-1", idp_username: "fixture.admin" };
}

export interface ServiceRoutesScenarioInput {
  op_kind: "service_scenario" | "construct";
  construction?: "unknown-entity" | "duplicate-op" | "cta-without-route" | "invalid-chrome";
  authored_cta_override?: boolean;
  probes?: { method: string; path: string; body?: unknown }[];
}

function echoService() {
  return {
    list: async (query: unknown) => ({ echo: "list", query }),
    get: async (uuid: string) => ({ echo: "get", uuid }),
    create: async (entity: unknown) => ({ echo: "create", entity }),
    update: async (uuid: string, entity: unknown) => ({ echo: "update", uuid, entity }),
    delete: async (uuid: string, version: number) => ({ echo: "delete", uuid, version }),
    clonable: false,
    auditable: false,
  };
}

function reviewRoute(input: ServiceRoutesScenarioInput, copy = false): any {
  const unknown = input.construction === "unknown-entity";
  const invalid = input.construction === "invalid-chrome";
  return {
    method: "POST",
    path: copy ? "/api/v1/actions/fixture-items/:uuid/review-copy" : "/api/v1/actions/fixture-items/:uuid/review",
    auth: "user",
    permissions: ["fixture_item.review"],
    body: (raw: unknown) => raw,
    entity_op: {
      entity: unknown ? "missing_entity" : "fixture_item",
      op: "review",
      cta: { placement: "row", icon: "exec-start", color: invalid ? "destructive" : "success", variant: "outline" },
    },
    openapi: {
      summary: "Review a fixture item",
      description: "Fixture custom operation used to measure entity_op composition.",
      tags: ["fixture_items"],
      requestSchema: { type: "object" },
      responseSchema: { type: "object" },
    },
    handler: async (ctx: any) => ({ reviewed: ctx.params.uuid, note: ctx.body?.note ?? null }),
  };
}
function pingRoute(): any {
  return {
    method: "GET",
    path: "/api/v1/actions/fixture-ping/:code",
    auth: "public",
    openapi: {
      summary: "Ping the fixture service",
      description: "Public fixture RPC route used to measure OpenAPI derivation.",
      tags: ["fixture"],
      responseSchema: { type: "object", required: ["pong"], properties: { pong: { type: "string" } } },
    },
    handler: async (ctx: any) => ({ pong: ctx.params.code }),
  };
}

function fixtureMeta(input: ServiceRoutesScenarioInput): any {
  const authored = input.authored_cta_override
    ? [{ action_name: "review", translation_key: "fixture.actions.review_override" }]
    : input.construction === "cta-without-route"
      ? [{ action_name: "missing_op", translation_key: "fixture.actions.missing" }]
      : [];
  return {
    uid: "uuid",
    entities_ns: "fixture",
    display_field: "name",
    fields: [
      { key: "uuid", type: "uuid", label_key: "fixture.fields.uuid" },
      { key: "name", type: "string", label_key: "fixture.fields.name" },
    ],
    columns: [
      { key: "uuid", order: 1 },
      { key: "name", order: 2 },
    ],
    table: { row_custom_actions: authored },
  };
}

function buildHandler(input: ServiceRoutesScenarioInput): any {
  const rpcRoutes = input.construction === "duplicate-op" ? [reviewRoute(input), reviewRoute(input, true), pingRoute()] : [reviewRoute(input), pingRoute()];
  return makeServiceRoutes({
    info: { title: "Fixture Service", version: "1.0.0", description: "Service-routes composition fixture" },
    schemas: ["fixture"],
    serverUrl: "http://fixture-service.local",
    tags: [{ name: "fixture", description: "Fixture operations" }],
    entities: [{
      entityName: "fixture_item",
      service: echoService() as never,
      permissions: {
        meta: ["fixture_item.meta"], list: ["fixture_item.list"], get: ["fixture_item.get"],
        create: ["fixture_item.create"], update: ["fixture_item.update"], delete: ["fixture_item.delete"],
        export: ["fixture_item.export"],
      } as never,
      meta: fixtureMeta(input) as never,
      spec: { tag: "fixture_items", label: "fixture item" },
    }],
    rpc: [rpcRoutes],
  });
}

export async function executeServiceRoutesScenario(input: ServiceRoutesScenarioInput): Promise<unknown> {
  if (input.op_kind === "construct") {
    try {
      buildHandler(input);
      return { kind: "constructed" };
    } catch (error) {
      return { kind: "construction-error", error_name: (error as Error).name, message: (error as Error).message };
    }
  }
  await ensureAuthConfig();
  const identityHeaders = serializeAuthUserToHeaders(fixtureAdmin(), FIXTURE_AUTH_CONFIG as never);
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildHandler(input),
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const responses = [];
    for (const probe of input.probes ?? []) {
      const response = await fetch(`http://127.0.0.1:${port}${probe.path}`, {
        method: probe.method,
        headers: { "content-type": "application/json", ...identityHeaders } as never,
        body: probe.body !== undefined ? JSON.stringify(probe.body) : undefined,
      });
      const text = await response.text();
      let body: unknown = text;
      try { body = JSON.parse(text); } catch { /* text stays */ }
      responses.push({ status: response.status, content_type: response.headers.get("content-type"), body });
    }
    return { kind: "returned", responses };
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      setTimeout(resolve, 3000).unref();
    });
  }
}
