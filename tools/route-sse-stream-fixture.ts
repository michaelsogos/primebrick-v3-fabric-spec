/**
 * route-sse-stream-fixture — the ONE shared scenario-execution path for the
 * route SSE streaming contract. Used by BOTH the golden extractor and the
 * reference testee: divergence condemned by construction.
 *
 * REAL HTTP on the actual makeRpcRouter: a streaming:"sse" route whose
 * handler executes the action script declared by the scenario input. The
 * probe reads the raw response — status, headers, byte-exact body.
 * Bigint inputs are declared with the golden tagged-descriptor convention
 * and materialized in the fixture — never hand-written literals.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeRpcRouter } from "../../primebrick-v3-sdk/dist/http/rpc-router.js";

const stubTrafficPort = {
  consume: async () => ({ allowed: true, retry_after_sec: 0 }),
  reward: async () => undefined,
};

export interface SseAction {
  op: "send" | "comment" | "set-header" | "close";
  event?: { id?: string; event?: string; data?: unknown };
  text?: string;
  name?: string;
  value?: string;
}

export interface SseScenarioInput {
  op_kind: "http_probe";
  probe: { method: string; path: string };
  script: SseAction[];
}

/** Materialize tagged descriptors (`{"k":"bigint","v":"…"}`) into real
 * bigints — the input declares values, never implementation behavior. */
function materialize(value: unknown): unknown {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.map(materialize);
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (rec.k === "bigint" && typeof rec.v === "string") return BigInt(rec.v);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) out[k] = materialize(v);
    return out;
  }
  return value;
}

function buildRouter(script: SseAction[]) {
  return makeRpcRouter(
    [
      {
        method: "GET",
        path: "/api/v1/stream/events",
        auth: "public",
        streaming: "sse",
        handler: async (ctx) => {
          for (const action of script) {
            if (action.op === "set-header") {
              (ctx as { res: { setHeader: (n: string, v: string) => void } }).res.setHeader(action.name!, action.value!);
            } else if (action.op === "send") {
              const ev = action.event!;
              (ctx as { sse: { send: (e: never) => void } }).sse.send({
                ...(ev.id !== undefined ? { id: ev.id } : {}),
                ...(ev.event !== undefined ? { event: ev.event } : {}),
                data: materialize(ev.data),
              } as never);
            } else if (action.op === "comment") {
              (ctx as { sse: { comment: (t: string) => void } }).sse.comment(action.text!);
            } else if (action.op === "close") {
              (ctx as { sse: { close: () => void } }).sse.close();
            }
          }
        },
      },
    ],
    { trafficPort: stubTrafficPort as never },
  );
}

export async function executeSseScenario(input: SseScenarioInput): Promise<unknown> {
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildRouter(input.script) as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    // The probe simulates EventSource — the surface under measurement is the
    // wire format consumed by EventSource, and a real EventSource client
    // ALWAYS carries Accept: text/event-stream (HTML spec). The SSE accept
    // guard (sdk 210f4d4) made that fidelity mandatory: a probe without it
    // measures a client that never existed.
    const response = await fetch(`http://127.0.0.1:${port}${input.probe.path}`, {
      method: input.probe.method,
      headers: { accept: "text/event-stream" },
    });
    const bodyText = await response.text();
    const headers: Record<string, string> = {};
    for (const name of ["content-type", "cache-control", "connection", "x-accel-buffering", "x-content-type-options", "x-conversation-uuid"]) {
      const v = response.headers.get(name);
      if (v !== null) headers[name] = v;
    }
    return { kind: "returned", status: response.status, headers, body_text: bodyText };
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      setTimeout(resolve, 3000).unref();
    });
  }
}
