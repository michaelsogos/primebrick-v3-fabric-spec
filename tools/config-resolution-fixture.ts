/**
 * config-resolution-fixture — the ONE shared scenario-execution path for the
 * config resolution behavioral contract. Used by BOTH the golden extractor
 * and the TS reference testee: divergence is condemned by construction.
 *
 * The contract measured here: a booting microservice loads its module config
 * once through the REAL ConfigLoader (cache semantics, fail-closed vocabulary),
 * discovers BE-owned shared config through the REAL fetchSharedConfig against
 * the REAL subscribeSharedConfig responder (the same wiring the BE uses), and
 * reacts to config.changed broadcasts through the REAL subscribeConfigChanged.
 *
 * Broker: REUSES the dedicated lifecycle fixture broker on 4229 — config.get /
 * config.changed are fixed platform constants exactly like the lifecycle
 * subjects (no namespace isolation possible) and the dev-stack BE answers
 * config.get with fleet-sealed responses. Never the dev broker.
 *
 * ORDERING CONTRACT: scenarios assume catalog order —
 *   1. shared-config/no-responder runs when NOTHING is subscribed on config.get
 *   2. shared-config/timeout mounts its own silent subscriber and cleans it up
 *   3. shared-config/happy-path mounts the real responder (left mounted —
 *      nothing later in the catalog depends on config.get absence)
 * Scenario execution is sequential in extraction AND in both testees, so the
 * ordering holds by construction.
 */
import { NatsClient } from "../../primebrick-v3-sdk/dist/nats/nats-client.js";
import { ConfigLoader } from "../../primebrick-v3-sdk/dist/config/config-loader.js";
import {
  CONFIG_CHANGED_SUBJECT,
  SHARED_CONFIG_SUBJECT,
  fetchSharedConfig,
  subscribeConfigChanged,
  subscribeSharedConfig,
} from "../../primebrick-v3-sdk/dist/config/shared-config.js";
import { MessageKeyProvider, setMessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";
import { decodeInboundMessage, encodeOutboundMessage } from "../../primebrick-v3-sdk/dist/nats/message-codec.js";
import { headers as natsHeaders } from "../../primebrick-v3-sdk/node_modules/@nats-io/transport-node/index.js";
import { describeValue } from "./write-fixture.ts";

export const CONFIG_NATS_URL = process.env.LIFECYCLE_NATS_URL ?? "nats://127.0.0.1:4229";
export const FIXTURE_PART_B = "FIXTURE-FAKE-parteB-config-resolution-surface";

/** Full-shape fixture SharedConfig — exercises nested telemetry, integers,
 *  booleans, arrays and strings through the sealed round-trip. */
export const FIXTURE_SHARED_CONFIG = {
  redis_url: "redis://127.0.0.1:6399",
  telemetry: {
    enabled: true,
    otlp_endpoint: "http://127.0.0.1:4318",
    sampler: "traceidratio",
    sampler_arg: 0.25,
    log_format: "json",
    log_level: "debug",
  },
  security_rate_limit_auth_public_user_points: 100,
  security_rate_limit_auth_public_user_duration_sec: 300,
  security_rate_limit_ip_escalation_steps_sec: [60, 300, 900],
  security_rate_limit_behind_reverse_proxy: true,
  security_rate_limit_trusted_proxies: "127.0.0.1,10.0.0.0/8",
};

interface CapturedFrame {
  subject: string;
  payload: unknown;
}

let wiringPromise: Promise<{ nc: unknown; buffer: CapturedFrame[] }> | null = null;

/** One-time process wiring: fixture key provider + NATS connection. The
 *  config.get capture subscriber is NOT mounted here — a permanent subscriber
 *  would invalidate the no-responder scenario (the server's 503 fast-fail
 *  fires only when ZERO subscribers exist). Capture mounts per-scenario in
 *  the happy-path branch only. */
export async function ensureConfigWiring(): Promise<{ nc: any; buffer: CapturedFrame[] }> {
  if (wiringPromise) return wiringPromise;
  wiringPromise = (async () => {
    const provider = new MessageKeyProvider(async () => ({
      generation: 1,
      generations: { "1": FIXTURE_PART_B },
    }));
    await provider.refresh();
    setMessageKeyProvider(provider);
    const nc = await NatsClient.getConnection(CONFIG_NATS_URL);
    const buffer: CapturedFrame[] = [];
    await nc.flush();
    return { nc, buffer };
  })();
  return wiringPromise;
}

export interface ConfigScenarioInput {
  op_kind:
    | "loader_get"
    | "loader_preload_error"
    | "loader_require"
    | "loader_typed"
    | "loader_invalidate"
    | "fetch_shared"
    | "config_changed";
  rows?: { key: string; value: string | null }[];
  rows_after?: { key: string; value: string | null }[];
  responder_mode?: "real" | "none" | "silent";
  keys?: string[];
}

function memoryPort(initial: { key: string; value: string | null }[]) {
  const state = { rows: initial };
  return {
    state,
    port: {
      findAll: async () => state.rows,
    },
  };
}

async function waitFor(cond: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (cond()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Execute ONE config-resolution scenario: real units, real NATS, wire-truth
 *  capture. Outcomes are projected through describeValue at the boundary —
 *  same wire-truth encoding as every other behavioral surface. */
export async function executeConfigScenario(input: ConfigScenarioInput): Promise<unknown> {
  return describeValue(await executeConfigScenarioRaw(input));
}

async function executeConfigScenarioRaw(input: ConfigScenarioInput): Promise<unknown> {
  // ── loader scenarios — pure, port-injected, no NATS needed ──────────────
  if (input.op_kind === "loader_get") {
    const loader = new ConfigLoader(memoryPort(input.rows ?? []).port as never);
    await loader.load();
    return {
      kind: "returned",
      get_present: loader.get("nats_url"),
      get_null_valued: loader.get("nullable_key"),
      get_absent: loader.get("absent_key"),
      get_all: loader.getAll(),
    };
  }

  if (input.op_kind === "loader_preload_error") {
    const loader = new ConfigLoader(memoryPort([]).port as never);
    let error: string | null = null;
    try {
      loader.get("any_key");
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    return { kind: "returned", error };
  }

  if (input.op_kind === "loader_require") {
    const loader = new ConfigLoader(memoryPort(input.rows ?? []).port as never);
    await loader.load();
    const capture = (key: string): string | null => {
      try {
        loader.require(key);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    };
    return {
      kind: "returned",
      require_missing_error: capture("absent_key"),
      require_null_error: capture("null_key"),
      require_empty_error: capture("empty_key"),
      require_present_value: loader.require("present_key"),
    };
  }

  if (input.op_kind === "loader_typed") {
    const loader = new ConfigLoader(memoryPort(input.rows ?? []).port as never);
    await loader.load();
    const toInt = (v: string) => Number.parseInt(v, 10);
    let missingError: string | null = null;
    try {
      loader.requireTyped("absent_key", toInt);
    } catch (e) {
      missingError = e instanceof Error ? e.message : String(e);
    }
    return {
      kind: "returned",
      get_typed_present: loader.getTyped("http_port", toInt),
      get_typed_missing: loader.getTyped("absent_key", toInt),
      require_typed_present: loader.requireTyped("http_port", toInt),
      require_typed_missing_error: missingError,
    };
  }

  if (input.op_kind === "loader_invalidate") {
    const mem = memoryPort(input.rows ?? []);
    const loader = new ConfigLoader(mem.port as never);
    await loader.load();
    const stale = loader.get("mutable_key");
    mem.state.rows = input.rows_after ?? [];
    loader.invalidate();
    let errorAfterInvalidate: string | null = null;
    try {
      loader.get("mutable_key");
    } catch (e) {
      errorAfterInvalidate = e instanceof Error ? e.message : String(e);
    }
    await loader.load();
    return {
      kind: "returned",
      stale_before_invalidate: stale,
      error_after_invalidate: errorAfterInvalidate,
      fresh_after_reload: loader.get("mutable_key"),
    };
  }

  // ── NATS scenarios — real units on the fixture broker ───────────────────
  if (input.op_kind === "fetch_shared") {
    const { nc, buffer } = await ensureConfigWiring();
    buffer.length = 0;

    if (input.responder_mode === "silent") {
      // a subscriber that receives but NEVER replies — the caller must hit
      // the timeout path, not the 503 path. It still CAPTURES the request:
      // wire truth that the request was published and the caller timed out
      // anyway — a stronger outcome than the bare degradation.
      const silent = nc.subscribe(SHARED_CONFIG_SUBJECT);
      void (async () => {
        for await (const msg of silent) {
          try {
            const decoded = (await decodeInboundMessage<unknown>(msg.data, msg.headers)).data;
            buffer.push({ subject: SHARED_CONFIG_SUBJECT, payload: decoded });
          } catch (captureErr) {
            process.stderr.write(`capture-drop config.get: ${String(captureErr)}\n`);
          }
        }
      })();
      await nc.flush();
      try {
        let threw = false;
        let fetched: unknown = null;
        try {
          fetched = await fetchSharedConfig(NatsClient);
        } catch {
          threw = true;
        }
        const frames = buffer.filter((f) => f.subject === SHARED_CONFIG_SUBJECT);
        return { kind: "returned", fetched, threw, request_frames: frames.map(({ subject, payload }) => ({ subject, payload })) };
      } finally {
        silent.unsubscribe();
        await nc.flush();
      }
    }

    if (input.responder_mode === "real") {
      // Wire-truth capture of the request — observation only, never replies.
      const capture = nc.subscribe(SHARED_CONFIG_SUBJECT);
      void (async () => {
        for await (const msg of capture) {
          try {
            const decoded = (await decodeInboundMessage<unknown>(msg.data, msg.headers)).data;
            buffer.push({ subject: SHARED_CONFIG_SUBJECT, payload: decoded });
          } catch (captureErr) {
            process.stderr.write(`capture-drop config.get: ${String(captureErr)}\n`);
          }
        }
      })();
      // The REAL BE-side wiring — same function primebrick-be-v3 uses.
      await subscribeSharedConfig(NatsClient, () => FIXTURE_SHARED_CONFIG);
      await nc.flush();
    }
    // responder_mode "none" — nothing mounted: the 503 no-responder path.

    let threw = false;
    let fetched: unknown = null;
    try {
      fetched = await fetchSharedConfig(NatsClient);
    } catch {
      threw = true;
    }
    const frames = buffer.filter((f) => f.subject === SHARED_CONFIG_SUBJECT);
    return {
      kind: "returned",
      fetched,
      threw,
      request_frames: frames.map(({ subject, payload }) => ({ subject, payload })),
    };
  }

  if (input.op_kind === "config_changed") {
    await ensureConfigWiring();
    let received = false;
    let payload: unknown = null;
    await subscribeConfigChanged(NatsClient, async (p) => {
      received = true;
      payload = p;
    });
    // Same fire-and-forget sealed broadcast the real BE publishes on writes.
    await NatsClient.publishEphemeralLossy(CONFIG_CHANGED_SUBJECT, { keys: input.keys ?? [] });
    const fired = await waitFor(() => received, 5000);
    return { kind: "returned", received: fired, payload };
  }

  throw new Error(`unknown op_kind ${input.op_kind}`);
}
