/**
 * service-lifecycle-fixture — the ONE shared scenario-execution path for the
 * service lifecycle behavioral contract. Used by BOTH the golden extractor
 * and the TS reference testee: divergence is condemned by construction.
 *
 * The contract measured here: a booting microservice emits its lifecycle on
 * core NATS — service.register as request-reply (retrying until acked),
 * service.heartbeat and service.unregister fire-and-forget, every frame
 * envelope-sealed on the wire. Capture is the BE-role truth: the fixture
 * subscribes the lifecycle subjects exactly as the real BE does and records
 * the decoded payloads — never intercepted inside the registrar.
 */
import { NatsClient } from "../../primebrick-v3-sdk/dist/nats/nats-client.js";
import { ServiceRegistrar } from "../../primebrick-v3-sdk/dist/service/service-registrar.js";
import { SERVICE_SUBJECTS } from "../../primebrick-v3-sdk/dist/service/service-lifecycle-subjects.js";
import { MessageKeyProvider, setMessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";
import { decodeInboundMessage, encodeOutboundMessage } from "../../primebrick-v3-sdk/dist/nats/message-codec.js";
import { headers as natsHeaders } from "../../primebrick-v3-sdk/node_modules/@nats-io/transport-node/index.js";
import { describeValue } from "./write-fixture.ts";

/** Dedicated fixture broker — REQUIRED, never the dev-stack broker: the
 *  lifecycle subjects are fixed platform constants (no namespace isolation
 *  is possible without leaving the contract) and the real BE answers
 *  service.register with fleet-sealed acks. The broker is dev-stack governed
 *  (v1.2 spec-env, ARC naming) — never a manual docker run:
 *    dev-stack start spec-env     births spec-nats-lifecycle (group prime-bricks-specs)
 *    dev-stack stop spec-env      removes it — fixtures die by command, never by memory
 *  Same server version as the dev stack — same wire truth, zero sharing. */
export const LIFECYCLE_NATS_URL = process.env.LIFECYCLE_NATS_URL ?? "nats://127.0.0.1:4229";
export const FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface";

interface CapturedFrame {
  subject: string;
  payload: unknown;
}

let wiringPromise: Promise<{ buffer: CapturedFrame[] }> | null = null;

/** One-time process wiring: fixture key provider + NATS connection + the
 *  BE-role capture subscription. The register responder answers with a
 *  properly encoded ack — the registrar's retry loop depends on it. */
export async function ensureLifecycleWiring(): Promise<{ buffer: CapturedFrame[] }> {
  if (wiringPromise) return wiringPromise;
  wiringPromise = (async () => {
    const provider = new MessageKeyProvider(async () => ({
      generation: 1,
      generations: { "1": FIXTURE_PART_B },
    }));
    await provider.refresh();
    setMessageKeyProvider(provider);
    const nc = await NatsClient.getConnection(LIFECYCLE_NATS_URL);
    const buffer: CapturedFrame[] = [];
    for (const subject of ["service.register", "service.heartbeat", "service.unregister"]) {
      const sub = nc.subscribe(subject);
      void (async () => {
        for await (const msg of sub) {
          try {
            const decoded = (await decodeInboundMessage<unknown>(msg.data, msg.headers)).data;
            buffer.push({ subject, payload: decoded });
            if (subject === "service.register" && msg.reply) {
              const outbound = await encodeOutboundMessage({ registered: true });
              const hdrs = natsHeaders();
              for (const [k, v] of Object.entries(outbound.transportHeaders)) hdrs.set(k, v);
              nc.publish(msg.reply, outbound.payload, { headers: hdrs });
            }
          } catch (captureErr) {
            // undecodable frames are not fixture traffic — ignored, but
            // never silently while the surface is under measurement.
            process.stderr.write(`capture-drop ${subject}: ${String(captureErr)}
`);
          }
        }
      })();
    }
    return { buffer };
  })();
  return wiringPromise;
}

export interface LifecycleScenarioInput {
  op_kind: "register" | "heartbeat" | "unregister" | "gateway_reconnect" | "periodic_reregister";
  config: Record<string, unknown>;
  with_health_check?: boolean;
}

async function waitForFrames(buffer: CapturedFrame[], subject: string, count: number, timeoutMs: number): Promise<CapturedFrame[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = buffer.filter((f) => f.subject === subject);
    if (found.length >= count) return found;
    if (Date.now() > deadline) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Execute ONE lifecycle scenario: build the REAL ServiceRegistrar with the
 *  declared config, perform the operation, report the frames the BE role
 *  captured. Heartbeat uses a 60s interval — any frame arriving within the
 *  5s probe window is the contractual immediate-first emission, proven
 *  structurally (never by timing luck). */
export async function executeLifecycleScenario(input: LifecycleScenarioInput): Promise<unknown> {
  // outcomes are wire-encoded at the fixture boundary: ext-json revives
  // integers as bigint on the wire, so the tagged descriptors ARE the raw
  // contract — positional volatile masking stays runner-side.
  return describeValue(await executeLifecycleScenarioRaw(input));
}

async function executeLifecycleScenarioRaw(input: LifecycleScenarioInput): Promise<unknown> {
  const { buffer } = await ensureLifecycleWiring();
  buffer.length = 0;
  // contract truth (service-registrar.ts:305): the health check function
  // owns the WHOLE verdict — {http_healthy, checks} — never just the checks.
  const healthFn = input.with_health_check
    ? () => ({ http_healthy: true, checks: { fixture_probe: { ok: true } } })
    : undefined;
  const registrar = new ServiceRegistrar(
    NatsClient as never,
    { serviceCode: "lifecycle_spec", baseUrl: "http://127.0.0.1:9999", endpoints: {}, partOf: "spec", ...input.config } as never,
    healthFn as never,
  );

  if (input.op_kind === "register") {
    await registrar.register();
    const frames = await waitForFrames(buffer, "service.register", 1, 5000);
    return { kind: "returned", frames: frames.map(({ subject, payload }) => ({ subject, payload })) };
  }

  if (input.op_kind === "heartbeat") {
    await registrar.register();
    buffer.length = 0;
    const timer = registrar.startHeartbeat() as { unref?: () => void };
    try {
      const frames = await waitForFrames(buffer, "service.heartbeat", 1, 5000);
      return {
        kind: "returned",
        arrived_before_interval: frames.length >= 1,
        frames: frames.map(({ subject, payload }) => ({ subject, payload })),
      };
    } finally {
      clearInterval(timer as never);
    }
  }

  if (input.op_kind === "gateway_reconnect") {
    await registrar.register();
    buffer.length = 0;
    // The inverted beacon contract (R.50 — user-ratified beacon extinction):
    // a sealed service.gateway_online frame is published on the bus exactly
    // as a legacy/mixed-fleet gateway would, and the registrar must IGNORE
    // it — convergence is rendezvous-by-repetition only. The observation is
    // a fixed 3s window: absence cannot be count-based by construction, and
    // a reacting implementation fires within milliseconds of the publish
    // (the pre-extinction golden measured the reaction well inside 1s), so
    // the window width is empirical margin, never a timing guess. No periodic
    // frame can interfere: this scenario never starts the heartbeat.
    await NatsClient.publishEphemeralLossy(SERVICE_SUBJECTS.GATEWAY_ONLINE, {
      at: "2026-01-02T03:04:05.000Z",
    });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const frames = buffer.filter((f) => f.subject === "service.register");
    return {
      kind: "returned",
      beacon_ignored: frames.length === 0,
      frames: frames.map(({ subject, payload }) => ({ subject, payload })),
    };
  }

  if (input.op_kind === "periodic_reregister") {
    // rendezvous-by-repetition contract (R.48): after the boot registration,
    // service.register frames must keep arriving on the heartbeat cadence
    // with NO external trigger at all — no beacon, no reconnect, nothing.
    // The scenario compresses time: a 200ms interval makes the steady-state
    // cadence observable inside the probe window. Count-based waiting (never
    // wall-clock windowing): two re-registration frames within the timeout
    // prove convergence structurally, on any host load.
    const timed = new ServiceRegistrar(
      NatsClient as never,
      { serviceCode: "lifecycle_spec", baseUrl: "http://127.0.0.1:9999", endpoints: {}, partOf: "spec", heartbeatIntervalMs: 200, ...input.config } as never,
      healthFn as never,
    );
    await timed.register();
    buffer.length = 0;
    const timer = timed.startHeartbeat() as { unref?: () => void };
    try {
      const frames = await waitForFrames(buffer, "service.register", 2, 8000);
      return {
        kind: "returned",
        converged_without_beacon: frames.length >= 2,
        frames: frames.map(({ subject, payload }) => ({ subject, payload })),
      };
    } finally {
      clearInterval(timer as never);
    }
  }

  // unregister — fire-and-forget: the frame IS the outcome
  await registrar.unregister();
  const frames = await waitForFrames(buffer, "service.unregister", 1, 5000);
  return { kind: "returned", frames: frames.map(({ subject, payload }) => ({ subject, payload })) };
}
