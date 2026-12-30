/**
 * auth-gateway-identity-fixture — the ONE shared scenario-execution path for
 * the auth gateway-identity behavioral contract. Used by BOTH the golden
 * extractor and the TS reference testee: divergence is condemned by
 * construction.
 *
 * The contract measured here: the header wire format the BE produces and
 * microservices consume (serializeAuthUserToHeaders /
 * deserializeAuthUserFromHeaders), the gateway-resolved verification
 * taxonomy (verifyAuthGatewayResolved), and the auth-config cache unit
 * semantics (init/load/get/invalidate — boot step 4). PURE surface: no
 * broker, no network — fixture inputs, deterministic offline extraction.
 *
 * ORDERING CONTRACT: cache scenarios assume catalog order —
 *   1. cache/load-before-init-throws runs with the module port NEVER
 *      initialized (module-level state — first scenario in the process)
 *   2. cache/get-before-load-throws initializes the port but never loads
 *   3. cache/load-invalidate-reload exercises the full cycle
 * Scenario execution is sequential in extraction AND in both testees, so the
 * ordering holds by construction.
 */
import {
  getAuthConfig,
  initAuthConfig,
  invalidateAuthConfig,
  loadAuthConfig,
} from "../../primebrick-v3-sdk/dist/auth/auth-config-cache.js";
import {
  deserializeAuthUserFromHeaders,
  serializeAuthUserToHeaders,
} from "../../primebrick-v3-sdk/dist/auth/auth-user-serializer.js";
import { verifyAuthGatewayResolved } from "../../primebrick-v3-sdk/dist/auth/verify.js";

/** Default-auth config: gateway mode, default header names (empty override
 *  object — the defaults are the contract under measurement). */
export const FIXTURE_AUTH_CONFIG = { mode: "GATEWAY", gateway: { headers: {} } };

function headerProvider(obj: Record<string, string>): { getHeader(name: string): string | undefined } {
  return { getHeader: (name: string) => obj[name] };
}

/** Project an AuthUser into plain JSON wire truth — permissions Set becomes
 *  an array in insertion order (the wire join order), absent optional keys
 *  stay absent. */
export function projectUser(user: any): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: user.id,
    idp_code: user.idp_code,
    email: user.email,
    name: user.name,
    roles: [...user.roles],
    permissions: Array.from(user.permissions ?? []),
    isAdmin: user.isAdmin,
    isSystem: user.isSystem,
    idp_org: user.idp_org,
  };
  // presence-conditional, positionally exact: deserializeAuthUserFromHeaders
  // always carries both keys (null/[]), verifyApiKey never does — the wire
  // truth is presence in the source object, and deepEqual compares keys
  // positionally so they insert exactly where the contract expects them
  if ("org_uuid" in user) out.org_uuid = user.org_uuid;
  if ("team_uuids" in user) out.team_uuids = [...user.team_uuids];
  out.idp_username = user.idp_username;
  if (user.locale !== undefined) out.locale = user.locale;
  return out;
}

function userFromInput(input: Record<string, unknown>): any {
  const u = input as any;
  return {
    id: u.id,
    idp_code: u.idp_code,
    email: u.email ?? null,
    name: u.name ?? null,
    roles: u.roles ?? [],
    permissions: new Set((u.permissions as string[]) ?? []),
    isAdmin: u.isAdmin === true,
    isSystem: u.isSystem === true,
    idp_org: u.idp_org ?? null,
    idp_username: u.idp_username ?? null,
    ...(u.org_uuid !== undefined ? { org_uuid: u.org_uuid } : {}),
    ...(u.team_uuids !== undefined ? { team_uuids: u.team_uuids } : {}),
    ...(u.locale !== undefined ? { locale: u.locale } : {}),
  };
}

export interface AuthScenarioInput {
  op_kind:
    | "cache_load_before_init"
    | "cache_get_before_load"
    | "cache_load_invalidate_reload"
    | "serialize"
    | "deserialize"
    | "verify";
  user?: Record<string, unknown>;
  headers?: Record<string, string>;
}

/** Fixture auth port — mutable config object behind the port interface, so
 *  the invalidate-reload scenario can prove staleness and re-read. */
function fixturePort(config: unknown) {
  const state = { config };
  return {
    state,
    port: { load: async () => state.config },
  };
}

export async function executeAuthScenario(input: AuthScenarioInput): Promise<unknown> {
  if (input.op_kind === "cache_load_before_init") {
    // MUST run before any initAuthConfig in this process — catalog order.
    let error: string | null = null;
    try {
      await loadAuthConfig();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    return { kind: "returned", error };
  }

  if (input.op_kind === "cache_get_before_load") {
    const fp = fixturePort({ ...FIXTURE_AUTH_CONFIG, roles_path: "v1-marker" });
    initAuthConfig(fp.port as never);
    let error: string | null = null;
    try {
      getAuthConfig();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    return { kind: "returned", error };
  }

  if (input.op_kind === "cache_load_invalidate_reload") {
    const fp = fixturePort({ ...FIXTURE_AUTH_CONFIG, roles_path: "v1-marker" });
    initAuthConfig(fp.port as never);
    await loadAuthConfig();
    const loadedFirst = (getAuthConfig() as any).roles_path ?? null;
    // mutate the port behind the cache — the cache must NOT see it
    fp.state.config = { ...FIXTURE_AUTH_CONFIG, roles_path: "v2-marker" } as never;
    const staleAfterMutation = (getAuthConfig() as any).roles_path ?? null;
    invalidateAuthConfig();
    let errorAfterInvalidate: string | null = null;
    try {
      getAuthConfig();
    } catch (e) {
      errorAfterInvalidate = e instanceof Error ? e.message : String(e);
    }
    await loadAuthConfig();
    return {
      kind: "returned",
      loaded_first: loadedFirst,
      stale_after_mutation: staleAfterMutation,
      error_after_invalidate: errorAfterInvalidate,
      loaded_second: (getAuthConfig() as any).roles_path ?? null,
    };
  }

  if (input.op_kind === "serialize") {
    const user = userFromInput(input.user ?? {});
    const headers = serializeAuthUserToHeaders(user, FIXTURE_AUTH_CONFIG as never);
    return { kind: "returned", headers };
  }

  if (input.op_kind === "deserialize") {
    const user = deserializeAuthUserFromHeaders(headerProvider(input.headers ?? {}), FIXTURE_AUTH_CONFIG as never);
    return { kind: "returned", user: projectUser(user) };
  }

  if (input.op_kind === "verify") {
    let error: string | null = null;
    let errorCode: string | null = null;
    let user: unknown = null;
    try {
      const u = await verifyAuthGatewayResolved(headerProvider(input.headers ?? {}), FIXTURE_AUTH_CONFIG as never);
      user = projectUser(u);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      errorCode = (e as any)?.internal_code ?? null;
    }
    return { kind: "returned", user, error, error_code: errorCode };
  }

  throw new Error(`unknown op_kind ${input.op_kind}`);
}
