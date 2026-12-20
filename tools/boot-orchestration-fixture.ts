/** boot-orchestration fixture driver — shared execution path for extraction and testee.
 *
 * Spawns the boot-entry subprocess (the REAL createMicroservice) against the
 * isolated fixture broker, playing the BE role: config.get responder,
 * service.register ack responder, lifecycle frame capture. The measured
 * outcome combines the subprocess self-report (trace, probes), the BE-wire
 * frames and the exit behavior — the result as the system sees it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { readFileSync, unlinkSync } from "node:fs";
import { NatsClient } from "../../primebrick-v3-sdk/dist/nats/nats-client.js";
import { MessageKeyProvider, setMessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";
import { decodeInboundMessage, encodeOutboundMessage } from "../../primebrick-v3-sdk/dist/nats/message-codec.js";
import { LIFECYCLE_NATS_URL } from "./service-lifecycle-fixture.js";
import { headers as natsHeaders } from "../../primebrick-v3-sdk/node_modules/@nats-io/transport-node/index.js";
const FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface";
// vault-hint scenarios: the scripted rotation flips the service-side vault to
// generation 2 — the driver must decode frames sealed with EITHER generation,
// exactly like a live BE inside the retained key window.
const FIXTURE_PART_B_GEN2 = "FIXTURE-FAKE-parteB-gen2-vault-hint";
const ENTRY_DIR = join(import.meta.dir, "fixtures", "boot-orchestration");

interface CapturedFrame {
  subject: string;
  payload: unknown;
  /** plaintext envelope generation tag — wire truth, readable without the key. */
  gen?: number;
}

/** raw envelope gen read — the envelope is ext-json with plaintext metadata
 *  (`{enc, gen, iv, data}`); the generation tag is number-shaped by contract. */
function rawEnvelopeGen(data: Uint8Array): number | undefined {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(data)) as { gen?: unknown };
    return typeof parsed?.gen === "number" ? parsed.gen : undefined;
  } catch {
    return undefined;
  }
}

let wiringPromise: Promise<{ buffer: CapturedFrame[] }> | null = null;

async function ensureWiring(): Promise<{ buffer: CapturedFrame[] }> {
  if (wiringPromise) return wiringPromise;
  wiringPromise = (async () => {
    const provider = new MessageKeyProvider(async () => ({
      generation: 1,
      generations: { "1": FIXTURE_PART_B, "2": FIXTURE_PART_B_GEN2 },
    }));
    await provider.refresh();
    setMessageKeyProvider(provider);
    const nc = await NatsClient.getConnection(LIFECYCLE_NATS_URL);
    const buffer: CapturedFrame[] = [];
    for (const subject of ["service.register", "service.heartbeat", "service.unregister", "config.get", "probe.vault-hint"]) {
      const sub = nc.subscribe(subject);
      void (async () => {
        for await (const msg of sub) {
          try {
            const decoded = (await decodeInboundMessage<unknown>(msg.data, msg.headers)).data;
            buffer.push({ subject, payload: decoded, gen: rawEnvelopeGen(msg.data) });
            if (msg.reply) {
              const registerError = subject === "service.register" ? validateRegisterPayload(decoded) : null;
              const answer =
                subject === "config.get"
                  ? { telemetry: { enabled: false } }
                  : registerError !== null
                    ? { registered: false, error: registerError }
                    : { registered: true };
              const outbound = await encodeOutboundMessage(answer);
              const hdrs = natsHeaders();
              for (const [k, v] of Object.entries(outbound.transportHeaders)) hdrs.set(k, v);
              nc.publish(msg.reply, outbound.payload, { headers: hdrs });
            }
          } catch (captureErr) {
            process.stderr.write(`capture-drop ${subject}: ${String(captureErr)}\n`);
          }
        }
      })();
    }
    return { buffer };
  })();
  return wiringPromise;
}

/** validateRegisterPayload — fixture-side mirror of the production BE register
 * gate (service-lifecycle-subscriber.ts:55-60: non-empty code, base_url,
 * part_of or the registration is refused). Returns null when valid, otherwise
 * the exact error string the fixture publishes back — field names all listed
 * so the operator never plays whack-a-mole. The real BE additionally enforces
 * the service-code charset, namespace ownership and nav declaration shape;
 * those gates are enrollment-time and out of scope for the boot fixture,
 * whose contract is the required-field envelope.
 */
export function validateRegisterPayload(payload: unknown): string | null {
  const p = (payload ?? {}) as Record<string, unknown>;
  const missing: string[] = [];
  if (typeof p.code !== "string" || p.code.length === 0) missing.push("code");
  if (typeof p.base_url !== "string" || p.base_url.length === 0) missing.push("base_url");
  if (typeof p.part_of !== "string" || p.part_of.length === 0) missing.push("part_of");
  if (missing.length === 0) return null;
  return `service.register rejected — missing required field(s): ${missing.join(", ")} — requires non-empty code, base_url and part_of`;
}

export interface BootScenarioOutcome {
  scenario: string;
  boot_error: string | null;
  trace: string[];
  onready_count: number;
  probes: Record<string, unknown>;
  register_payload: unknown;
  heartbeat_health: unknown;
  exit_code: number | null;
  spawn_error: string | null;
  /** vault-hint scenarios only — wire generation tags + payloads of the probe
   *  frames the service process published through its own sealing wiring.
   *  Omitted (never empty) for every other scenario: zero golden churn. */
  probe_frames?: { gen: number | undefined; payload: unknown }[];
}

function waitFor(buffer: CapturedFrame[], subject: string, timeoutMs: number): Promise<CapturedFrame | null> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const found = buffer.find((f) => f.subject === subject);
      if (found) return resolve(found);
      if (Date.now() > deadline) return resolve(null);
      setTimeout(tick, 50);
    };
    tick();
  });
}

const SCENARIO_PORTS: Record<string, number> = {
  "boot-happy": 39881,
  shutdown: 39882,
  degraded: 39883,
  remediation: 39884,
  unbranded: 39885,
  "no-vault": 39886,
  "vault-hint-matching": 39887,
  "vault-hint-foreign-scope": 39888,
  "vault-hint-foreign-name": 39890,
  "vault-hint-loss": 39891,
};

export async function executeBootScenario(input: { scenario: string }): Promise<BootScenarioOutcome> {
  const scenario = input.scenario;
  const { buffer } = await ensureWiring();
  const port = SCENARIO_PORTS[scenario] ?? 39889;
  const framesBefore = buffer.length;

  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    SYSTEMROOT: process.env.SYSTEMROOT ?? "",
    SYSTEMDRIVE: process.env.SYSTEMDRIVE ?? "",
    TEMP: process.env.TEMP ?? "",
    TMP: process.env.TMP ?? "",
    BOOT_SCENARIO: scenario,
    BOOT_HTTP_PORT: String(port),
    BOOT_NATS_URL: LIFECYCLE_NATS_URL,
  };

  const child: ChildProcess = spawn("bun", ["boot-entry.ts"], {
    cwd: ENTRY_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let spawnError: string | null = null;
  child.stdout?.on("data", (d) => (stdout += d.toString()));
  child.stderr?.on("data", (d) => {
    const line = d.toString();
    if (!line.includes("[primebrick-bootfixture")) spawnError = (spawnError ?? "") + line.slice(0, 400);
  });

  const outcome: BootScenarioOutcome = await new Promise((resolve) => {
    let outcomeJson: any = null;
    let exited: number | null = null;
    const tryFinish = async () => {
      if (!outcomeJson) return;
      if (scenario === "shutdown" && exited === null) return;
      // let the wire settle so register/heartbeat/unregister frames land in the buffer
      await new Promise((r) => setTimeout(r, scenario === "shutdown" ? 2500 : 1500));
      const frames = buffer.slice(framesBefore);
      const register = frames.find((f) => f.subject === "service.register");
      const heartbeat = frames.find((f) => f.subject === "service.heartbeat");
      const unregister = frames.find((f) => f.subject === "service.unregister");
      let fileTrace: string[] = [];
      try {
        const raw = readFileSync(join(ENTRY_DIR, `trace-${port}.jsonl`), "utf-8");
        fileTrace = raw.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
        unlinkSync(join(ENTRY_DIR, `trace-${port}.jsonl`));
      } catch {
        /* no trace file */
      }
      resolve({
        scenario,
        boot_error: outcomeJson.boot_error ?? null,
        trace: fileTrace.length ? fileTrace : outcomeJson.trace ?? [],
        onready_count: outcomeJson.onready_count ?? 0,
        probes: outcomeJson.probes ?? {},
        register_payload: register?.payload
          ? {
              code: (register.payload as any).code,
              service_version: (register.payload as any).service_version,
              base_url: (register.payload as any).base_url,
              part_of: (register.payload as any).part_of,
              endpoint_keys: Object.keys((register.payload as any).endpoints ?? {}).sort(),
              entities: (register.payload as any).endpoints?.entities ?? null,
              event_subjects: ((register.payload as any).endpoints?.events?.emits ?? []).map((e: any) => e.subject),
            }
          : null,
        heartbeat_health: (heartbeat?.payload as any)?.checks ?? null,
        exit_code: exited,
        spawn_error: spawnError,
        ...(scenario.startsWith("vault-hint")
          ? {
              probe_frames: frames
                .filter((f) => f.subject === "probe.vault-hint")
                .map((f) => ({ gen: f.gen, payload: f.payload })),
            }
          : {}),
      });
    };
    child.on("exit", (code) => {
      exited = code;
      void tryFinish();
    });
    child.stdout?.on("data", (d) => {
      const text = d.toString();
      const marker = text.match(/BOOT-OUTCOME:(\{.*\})/);
      if (marker && !outcomeJson) {
        try {
          outcomeJson = JSON.parse(marker[1]);
        } catch {
          outcomeJson = { parse_error: true };
        }
        if (scenario !== "shutdown" && child.exitCode === null) {
          // non-shutdown scenarios self-exit; give them a moment, then force
          setTimeout(() => {
            if (child.exitCode === null) child.kill();
          }, 800);
        }
        void tryFinish();
      }
    });
    setTimeout(() => {
      if (!outcomeJson) {
        if (child.exitCode === null) child.kill();
        resolve({
          scenario,
          boot_error: "TIMEOUT: no BOOT-OUTCOME within budget",
          trace: [],
          onready_count: 0,
          probes: {},
          register_payload: null,
          heartbeat_health: null,
          exit_code: null,
          spawn_error: (spawnError ?? "") + stdout.slice(-600),
        });
      }
    }, 45000);
  });

  if (child.exitCode === null) child.kill();
  return outcome;
}
