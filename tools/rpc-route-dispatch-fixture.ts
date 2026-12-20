/**
 * rpc-route-dispatch-fixture — the ONE shared scenario-execution path for
 * the rpc-route mechanical dispatch contract. Used by BOTH the golden
 * extractor and the TS reference testee: divergence condemned by construction.
 *
 * The measurement is REAL HTTP: the actual makeRpcRouter mounted as the
 * routeHandler of the actual createHttpServer on an OS-assigned loopback
 * port, real probes, wire-truth capture. Construction-time cases measure
 * the fail-fast contract in-process.
 *
 * Scope honesty: every route is auth:"public" — the dispatch mechanics are
 * measured without auth infrastructure; the auth-chain behaviors are
 * separate slices. POST validation routes declare traffic.ip_only (the
 * explicit audited fallback) and the router deps inject a stub trafficPort
 * — traffic enforcement is a separate slice; the injection point is the
 * real constructor boundary, never a mock of the router itself.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { AuthError } from "../../primebrick-v3-sdk/dist/auth/verify.js";
import { RbacDeniedError } from "../../primebrick-v3-sdk/dist/auth/rbac-enforce.js";

export interface DispatchScenarioInput {
  op_kind: "http_probe" | "construction";
  probe?: { method: string; path: string; headers?: Record<string, string>; body?: string };
  construction?: "no-permissions" | "mfa-non-user" | "wildcard-not-last";
}

const stubTrafficPort = {
  consume: async () => ({ allowed: true, retry_after_sec: 0 }),
  reward: async () => undefined,
};

function buildRouter() {
  return makeRpcRouter(
    [
      {
        method: "GET",
        path: "/api/v1/things/:uuid/probe",
        auth: "public",
        handler: async (ctx) => ({
          params: ctx.params,
          q: ctx.query.get("q"),
        }),
      },
      {
        // trailing wildcard `:file*` — captures zero or more remaining
        // segments (the module-assets serving shape; compilePath semantics
        // measured here because serving depends on it).
        method: "GET",
        path: "/api/v1/assets/:file*",
        auth: "public",
        handler: async (ctx) => ({
          file: ctx.params.file ?? null,
        }),
      },
      {
        method: "GET",
        path: "/api/v1/envelope/object",
        auth: "public",
        handler: async () => ({ answer: 42, nested: { ok: true }, list: ["a", "b"] }),
      },
      {
        method: "GET",
        path: "/api/v1/envelope/null",
        auth: "public",
        handler: async () => null,
      },
      {
        method: "GET",
        path: "/api/v1/control/redirect",
        auth: "public",
        handler: async () => ({ _control: "redirect", url: "/api/v1/envelope/object" }) as never,
      },
      {
        method: "GET",
        path: "/api/v1/control/response",
        auth: "public",
        handler: async () => ({ _control: "response", status: 201, body: { made: true } }) as never,
      },
      {
        method: "POST",
        path: "/api/v1/validate/issues",
        auth: "public",
        traffic: { ip_only: true },
        body: () => {
          const zodLike = new Error("validation failed") as Error & { issues: unknown[] };
          zodLike.issues = [
            { path: ["name"], code: "too_small", message: "name is required" },
            { path: ["address", "zip"], code: "invalid_string", message: "zip malformed" },
          ];
          throw zodLike;
        },
        handler: async () => ({ never: "reached" }),
      },
      {
        method: "POST",
        path: "/api/v1/validate/plain",
        auth: "public",
        traffic: { ip_only: true },
        body: () => {
          throw new Error("bad shape");
        },
        handler: async () => ({ never: "reached" }),
      },
      {
        method: "GET",
        path: "/api/v1/crash/auth",
        auth: "public",
        handler: async () => {
          throw new AuthError("AUTH_USER_CONTEXT_MISSING", "no identity context");
        },
      },
      {
        method: "GET",
        path: "/api/v1/crash/rbac",
        auth: "public",
        handler: async () => {
          throw new RbacDeniedError(["customer.read"]);
        },
      },
    ],
    { trafficPort: stubTrafficPort as never },
  );
}

async function probe(router: ReturnType<typeof buildRouter>, input: DispatchScenarioInput): Promise<unknown> {
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: router as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const p = input.probe!;
    const response = await fetch(`http://127.0.0.1:${port}${p.path}`, {
      method: p.method,
      headers: p.headers ?? {},
      body: p.body,
      redirect: "manual",
    });
    const contentType = response.headers.get("content-type") ?? null;
    const location = response.headers.get("location") ?? null;
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* non-json body — report raw text */
    }
    return { kind: "returned", status: response.status, content_type: contentType, location, body };
  } finally {
    // Keep-alive sockets would hold the close callback forever — close
    // stops accepting, then force-close the idle pool connections.
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      setTimeout(resolve, 3000).unref();
    });
  }
}

function construction(kind: string): unknown {
  try {
    if (kind === "no-permissions") {
      makeRpcRouter([
        { method: "GET", path: "/api/v1/secret", handler: async () => ({}) } as never,
      ]);
    } else if (kind === "wildcard-not-last") {
      // The reference validation fires only when the LAST segment is a
      // wildcard and an earlier segment also ends with '*' — a mid-path
      // ':rest*' before a literal tail is silently compiled as a plain
      // param named 'rest*' instead (extracted behavior, never assumed).
      makeRpcRouter([
        {
          method: "GET",
          path: "/api/v1/x/:rest*/:tail*",
          auth: "public",
          handler: async () => ({}),
        } as never,
      ]);
    } else {
      makeRpcRouter([
        {
          method: "GET",
          path: "/api/v1/public-mfa",
          auth: "public",
          mfa: { action: "x", target_resource: "y" },
          handler: async () => ({}),
        } as never,
      ]);
    }
    return { kind: "returned", constructed: true };
  } catch (err) {
    return {
      kind: "threw",
      error_name: (err as Error).name,
      message: (err as Error).message,
    };
  }
}

export async function executeDispatchScenario(input: DispatchScenarioInput): Promise<unknown> {
  if (input.op_kind === "construction") return construction(input.construction!);
  return probe(buildRouter(), input);
}
