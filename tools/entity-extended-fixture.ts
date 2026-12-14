/**
 * entity-extended-fixture — the ONE shared scenario-execution path for the
 * entity extended operations contract (W16b). Used by BOTH the golden
 * extractor and the reference testee: divergence condemned by construction.
 *
 * REAL HTTP on the actual makeEntityRouter with the extended echo service:
 * bulk/duplicate/audit/auditActors/checkExists capability presence is
 * declared per scenario — the registration conditions are part of the
 * measured contract. Same auth posture as the crud-core fixture.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeEntityRouter } from "../../primebrick-v3-sdk/dist/http/entity-router.js";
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
  return {
    id: "u-admin-1",
    idp_code: "loc",
    email: "admin@example.com",
    name: "Fixture Admin",
    roles: ["admin"],
    permissions: new Set<string>(),
    isAdmin: true,
    isSystem: false,
    idp_org: "org-1",
    idp_username: "fixture.admin",
  };
}

export interface ExtendedScenarioInput {
  op_kind: "entity_scenario" | "construct";
  service?: {
    clonable?: boolean;
    auditable?: boolean;
    audit_actors?: boolean;
    check_exists?: boolean;
    check_exists_result?: boolean;
  };
  permissions?: Record<string, string[] | false>;
  meta?: Record<string, unknown> | null;
  probes?: { method: string; path: string; body?: unknown }[];
}

function makeEchoService(input: ExtendedScenarioInput) {
  const svc: Record<string, unknown> = {
    list: async (query: unknown) => ({ echo: "list", query }),
    get: async (uuid: string) => ({ echo: "get", uuid }),
    create: async (entity: unknown) => ({ echo: "create", entity }),
    update: async (uuid: string, entity: unknown) => ({ echo: "update", uuid, entity }),
    delete: async (uuid: string, version: number, reasons?: unknown) => ({ echo: "delete", uuid, version, reasons }),
    restore: async (uuid: string, version: number, reasons?: unknown) => ({ echo: "restore", uuid, version, reasons }),
    purge: async (uuid: string, version: number) => ({ echo: "purge", uuid, version }),
    bulkDelete: async (items: unknown, reasons?: unknown) => ({ echo: "bulk_delete", items, reasons }),
    bulkRestore: async (items: unknown, reasons?: unknown) => ({ echo: "bulk_restore", items, reasons }),
    bulkUpdate: async (items: unknown) => ({ echo: "bulk_update", items }),
    duplicate: async (uuids: unknown) => ({ echo: "duplicate", uuids }),
    audit: async (uuid: string, page: number, limit: number) => ({ echo: "audit", uuid, page, limit }),
    clonable: input.service?.clonable === true,
    auditable: input.service?.auditable === true,
  };
  if (input.service?.audit_actors === true) {
    svc.auditActors = async (q: unknown) => ({ echo: "audit_actors", query: q });
  }
  if (input.service?.check_exists === true) {
    svc.checkExists = async (_filters: unknown) => input.service?.check_exists_result === true;
  }
  return svc;
}

const EXTENDED_PERMISSIONS: Record<string, string[]> = {
  meta: ["fixture_entity.meta"],
  list: ["fixture_entity.list"],
  get: ["fixture_entity.get"],
  create: ["fixture_entity.create"],
  update: ["fixture_entity.update"],
  delete: ["fixture_entity.delete"],
  restore: ["fixture_entity.restore"],
  purge: ["fixture_entity.purge"],
  audit: ["fixture_entity.audit"],
};

function buildHandler(input: ExtendedScenarioInput) {
  const service = makeEchoService(input);
  return makeEntityRouter({
    entityName: "fixture_entity",
    service: service as never,
    permissions: { ...EXTENDED_PERMISSIONS, ...(input.permissions ?? {}) } as never,
    ...(input.meta ? { meta: input.meta as never } : {}),
  });
}

export async function executeExtendedScenario(input: ExtendedScenarioInput): Promise<unknown> {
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
    routeHandler: buildHandler(input) as never,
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
      } as never);
      const text = await response.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* non-json body stays raw text */
      }
      responses.push({ status: response.status, body });
    }
    return { kind: "returned", responses };
  } finally {
    server.close();
  }
}
