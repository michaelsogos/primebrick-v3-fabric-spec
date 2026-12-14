/**
 * route-traffic-fixture — the ONE shared scenario-execution path for the
 * route traffic enforcement contract. Used by BOTH the golden extractor and
 * the reference testee: divergence condemned by construction.
 *
 * REAL HTTP on the actual makeRpcRouter: auth-public routes with traffic
 * declarations, the traffic port fixture-injected with verdict behavior
 * DECLARED by the input (never assumed), extractors declared as data and
 * materialized into real functions. Multi-probe cases observe the success
 * reward end-to-end through the port automaton.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { setSharedConfig } from "../../primebrick-v3-sdk/dist/config/shared-config.js";

const VALID_CONFIG_DEFAULTS = {
  security_rate_limit_auth_public_user_points: 5,
  security_rate_limit_auth_public_user_duration_sec: 60,
  security_rate_limit_auth_public_user_block_sec: 60,
  security_rate_limit_auth_public_ip_points: 20,
  security_rate_limit_auth_public_ip_duration_sec: 60,
  security_rate_limit_ip_escalation_steps_sec: [60],
  security_rate_limit_ip_escalation_reset_sec: 3600,
  security_rate_limit_behind_reverse_proxy: false,
  security_rate_limit_trusted_proxies: "127.0.0.1",
};

export interface TrafficScenarioInput {
  op_kind: "traffic_scenario" | "construct";
  config?: { behind_reverse_proxy?: boolean; trusted_proxies?: string };
  port?: {
    mode: "allow" | "deny" | "throw" | "match" | "reward-automaton";
    retry_after_sec?: number;
    deny_if?: { user_key_equals?: string; user_key_null?: boolean; ip_key_equals?: string; ip_key_has_colon?: boolean };
  };
  route?: {
    method?: string;
    auth?: string;
    traffic_class?: string;
    user_key_extractor?: { kind: "body-field"; field: string } | { kind: "throw" } | null;
    ip_only?: boolean;
    success_reward?: boolean;
    exempt_reason?: string;
    body_format?: string;
    echo_body?: boolean;
  };
  probes?: { method: string; path: string; headers?: Record<string, string>; body?: string }[];
}

function materializeExtractor(decl: TrafficScenarioInput["route"] extends infer R ? R : never): unknown {
  return decl;
}

function makeExtractor(decl: { kind: string; field?: string } | null | undefined) {
  if (!decl) return undefined;
  if (decl.kind === "throw") {
    return () => {
      throw new Error("extractor boom");
    };
  }
  if (decl.kind === "body-field") {
    const field = decl.field!;
    return (input: { body: unknown }) => {
      const body = input.body as Record<string, unknown> | undefined;
      return typeof body?.[field] === "string" ? (body[field] as string) : null;
    };
  }
  throw new Error(`unknown extractor kind ${decl.kind}`);
}

function makeFixturePort(spec: NonNullable<TrafficScenarioInput["port"]>) {
  const rewarded = new Set<string>();
  const consumed = new Set<string>();
  return {
    async consume(input: { user_key?: string | null; ip_key: string }) {
      if (spec.mode === "throw") throw new Error("redis connection refused");
      if (spec.mode === "allow") return { allowed: true as const };
      if (spec.mode === "deny") return { allowed: false as const, retry_after_sec: spec.retry_after_sec ?? 42 };
      if (spec.mode === "reward-automaton") {
        const key = input.user_key ?? null;
        if (key !== null && consumed.has(key) && !rewarded.has(key)) {
          return { allowed: false as const, retry_after_sec: 42 };
        }
        if (key !== null) consumed.add(key);
        return { allowed: true as const };
      }
      // match mode — deny iff the declared condition holds
      const d = spec.deny_if ?? {};
      let hit = false;
      if (d.user_key_equals !== undefined) hit = input.user_key === d.user_key_equals;
      if (d.user_key_null === true) hit = input.user_key == null;
      if (d.ip_key_equals !== undefined) hit = input.ip_key === d.ip_key_equals;
      if (d.ip_key_has_colon === true) hit = input.ip_key.includes(":");
      return hit
        ? { allowed: false as const, retry_after_sec: spec.retry_after_sec ?? 42 }
        : { allowed: true as const };
    },
    async reward(input: { user_key?: string | null }) {
      if (input.user_key) rewarded.add(input.user_key);
    },
  };
}

function buildRouter(input: TrafficScenarioInput) {
  const r = input.route ?? {};
  const traffic: Record<string, unknown> = {};
  if (r.traffic_class) traffic.class = r.traffic_class;
  const extractor = makeExtractor(r.user_key_extractor as never);
  if (extractor) traffic.user_key = extractor;
  if (r.ip_only === true) traffic.ip_only = true;
  if (r.success_reward === false) traffic.success_reward = false;
  if (r.exempt_reason) traffic.exempt_reason = r.exempt_reason;

  const route: Record<string, unknown> = {
    method: r.method ?? "POST",
    path: "/api/v1/login",
    auth: r.auth ?? "public",
    handler: async (ctx: { body: unknown }) => (r.echo_body ? { echoed: ctx.body } : { ok: true }),
  };
  if (Object.keys(traffic).length > 0) route.traffic = traffic;
  if (r.body_format) route.body_format = r.body_format;
  if (r.echo_body) route.body = (raw: unknown) => raw;

  return makeRpcRouter([route as never], { trafficPort: makeFixturePort(input.port ?? { mode: "allow" }) as never });
}

const RESPONSE_HEADERS = ["retry-after", "content-type"];

async function fireProbe(port: number, probe: NonNullable<TrafficScenarioInput["probes"]>[number]) {
  const response = await fetch(`http://127.0.0.1:${port}${probe.path}`, {
    method: probe.method,
    headers: probe.headers,
    body: probe.body,
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* text stays */
  }
  const headers: Record<string, string> = {};
  for (const name of RESPONSE_HEADERS) {
    const v = response.headers.get(name);
    if (v !== null) headers[name] = v;
  }
  return { status: response.status, headers, body };
}

export async function executeTrafficScenario(input: TrafficScenarioInput): Promise<unknown> {
  setSharedConfig({
    ...VALID_CONFIG_DEFAULTS,
    ...(input.config?.behind_reverse_proxy !== undefined
      ? { security_rate_limit_behind_reverse_proxy: input.config.behind_reverse_proxy }
      : {}),
    ...(input.config?.trusted_proxies !== undefined
      ? { security_rate_limit_trusted_proxies: input.config.trusted_proxies }
      : {}),
  } as never);

  if (input.op_kind === "construct") {
    try {
      buildRouter(input);
      return { kind: "constructed" };
    } catch (error) {
      return { kind: "construction-error", error_name: (error as Error).name, message: (error as Error).message };
    }
  }

  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildRouter(input) as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const responses = [];
    for (const probe of input.probes ?? []) {
      responses.push(await fireProbe(port, probe));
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
