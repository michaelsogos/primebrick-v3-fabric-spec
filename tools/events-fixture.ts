/**
 * events-fixture — the ONE shared scenario-execution path for events
 * emission behavioral outcomes. Used by BOTH the golden extractor
 * (tools/extract-events.ts) and the TS reference testee
 * (harness/testees/ts/events-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * The contract measured here: governed svc writes emit exactly one domain
 * event per affected row — JetStream-durable on ENTITY_EVENTS, envelope-
 * sealed on the wire (never plaintext — fabric-crypto surface territory),
 * fire-and-forget. Capture happens FROM THE STREAM: messages are read back
 * and unsealed with the same fixture key — never intercepted at the port.
 *
 * Scenario shape: same as write-path ({ arrange, op }) — the op is the ONE
 * measured governed write through the real entityService layer.
 * Outcome: { kind, result|error, events: [{subject, payload}] }.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { NatsClient } from "../../primebrick-v3-sdk/dist/nats/nats-client.js";
import { makeNatsEntityEventPort, ENTITY_EVENTS_STREAM } from "../../primebrick-v3-sdk/dist/nats/entity-events.js";
import { MessageKeyProvider, setMessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";
import { openEnvelope } from "../../primebrick-v3-sdk/dist/nats/message-envelope.js";
import { extJsonParse } from "../../primebrick-v3-core/src/ext-json.ts";
import { WriteItemEntity, writeConnectionString, makePool, resetWriteSchema, WRITE_SCHEMA, describeValue } from "./write-fixture.ts";

export const EVENTS_SERVICE_CODE = "spec";
export const EVENTS_NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";

/** fixture-fake key material — labeled fake by construction, never a real
 *  secret: the fabric-crypto surface doctrine. generation 1 only. */
export const FIXTURE_PART_B = "FIXTURE-FAKE-parteB-events-surface";

let wiringPromise: Promise<MessageKeyProvider> | null = null;

/** One-time process wiring: NATS connection + key provider + stream ensure
 *  with the contractual config. Idempotent per process — the extractor and
 *  the testee both call it per scenario, it binds once. */
export async function ensureEventsWiring(): Promise<MessageKeyProvider> {
  if (wiringPromise) return wiringPromise;
  wiringPromise = (async () => {
    const provider = new MessageKeyProvider(async () => ({
      generation: 1,
      generations: { "1": FIXTURE_PART_B },
    }));
    await provider.refresh();
    setMessageKeyProvider(provider);
    await NatsClient.getConnection(EVENTS_NATS_URL);
    const jsm = await NatsClient.getJetStreamManager();
    const streams = await jsm.streams.list().next().catch(() => []);
    const names = Array.isArray(streams) ? streams.map((s: { name: string }) => s.name) : [];
    if (!names.includes(ENTITY_EVENTS_STREAM)) {
      await jsm.streams.add({
        name: ENTITY_EVENTS_STREAM,
        subjects: ["events.>"],
        max_age: 72 * 3600 * 1e9,
        max_msgs_per_subject: 100,
        discard: "old" as never,
      });
    }
    return provider;
  })();
  return wiringPromise;
}

/** Read back every message on the fixture-owned subject space from the
 *  stream, unsealed. Capture is stream-side truth — never port-side. */
async function captureFixtureEvents(provider: MessageKeyProvider): Promise<Array<{ subject: string; payload: unknown }>> {
  const jsm = await NatsClient.getJetStreamManager();
  const js = await NatsClient.getJetStream();
  const filter = `events.${EVENTS_SERVICE_CODE}.>`;
  const consumerName = `spec-capture-${Date.now()}`;
  await jsm.consumers.add(ENTITY_EVENTS_STREAM, {
    durable_name: consumerName,
    filter_subject: filter,
    deliver_policy: "all" as never,
    ack_policy: "none" as never,
    replay_policy: "instant" as never,
  });
  const out: Array<{ subject: string; payload: unknown }> = [];
  try {
    const consumer = await js.consumers.get(ENTITY_EVENTS_STREAM, consumerName);
    for (;;) {
      const batch = await consumer.fetch({ max_messages: 20, expires: 1500 });
      let count = 0;
      for await (const msg of batch) {
        count++;
        const text = new TextDecoder().decode(msg.data);
        const envelope = extJsonParse(text) as never;
        const opened = await openEnvelope(envelope, (g) => {
          const k = provider.keyForGeneration(g);
          if (!k) throw new Error(`fixture key generation ${g} unavailable`);
          return k;
        });
        out.push({ subject: msg.subject, payload: opened.payload });
      }
      if (count < 20) break;
    }
  } finally {
    await jsm.consumers.delete(ENTITY_EVENTS_STREAM, consumerName).catch(() => undefined);
  }
  out.sort((a, b) => (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0));
  return out;
}

/** Deterministic settle for fire-and-forget emission: poll the stream info
 *  message count on the fixture subjects until stable — never a fixed
 *  sleep (audit-settle doctrine). */
async function settleEvents(): Promise<void> {
  const jsm = await NatsClient.getJetStreamManager();
  let last = -1, stable = 0;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const info = await jsm.streams.info(ENTITY_EVENTS_STREAM).catch(() => null);
    const n = (info as { state?: { messages?: number } } | null)?.state?.messages ?? 0;
    if (n === last) { stable += 1; if (stable >= 4) return; }
    else { stable = 0; last = n; }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("stream messages did not settle within 5s — fire-and-forget capture is non-deterministic");
}

/** Purge the fixture subject space — zero-residue doctrine on the shared
 *  dev broker. */
async function purgeFixtureEvents(): Promise<void> {
  const jsm = await NatsClient.getJetStreamManager();
  await jsm.streams.purge(ENTITY_EVENTS_STREAM, { filter: `events.${EVENTS_SERVICE_CODE}.>` }).catch(() => undefined);
}

export interface EventsScenario {
  arrange?: { sql: string[] };
  op: {
    kind: "create" | "update" | "delete" | "restore";
    payload: Record<string, unknown>;
    actor: string;
    withPort?: boolean;
  };
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

function projectPayload(payload: unknown): unknown {
  if (payload == null) return null;
  if (Array.isArray(payload)) return payload.map(projectPayload);
  if (typeof payload === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(payload as object)) {
      // emitted_at is client-clock volatile INDEPENDENT of the server write
      // stamps — millisecond collision with them is a coin flip that would
      // make positional ts numbering unstable across runs. No contractual
      // correlation exists between them (the envelope documents its own
      // emission instant, never ordering against db clocks), so the value
      // normalizes to a fixed mask before the positional pass.
      if (k === "emitted_at" && typeof (payload as never)[k] === "string") {
        o[k] = "<emitted-at>";
        continue;
      }
      o[k] = describeValue(projectPayload((payload as never)[k]));
    }
    return o;
  }
  return payload;
}

/** Execute one complete scenario: reset, arrange, wire NATS, governed svc
 *  write, settle, capture from the stream, purge. Returns the RAW outcome
 *  (unmasked — masking is the shared post-processing step). */
export async function executeEventsScenario(pool: pg.Pool, scenario: EventsScenario): Promise<Record<string, unknown>> {
  await resetWriteSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", WRITE_SCHEMA));
  }
  await purgeFixtureEvents();
  const provider = await ensureEventsWiring();
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [WRITE_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-events",
  });
  if (scenario.op.withPort !== false) {
    dal.eventPort = makeNatsEntityEventPort(EVENTS_SERVICE_CODE);
  }
  const op = scenario.op;
  try {
    const svc = dal.entityService({
      entity: WriteItemEntity as never,
      actor: () => op.actor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    } as never);
    let result: unknown;
    if (op.kind === "create") result = await svc.create(op.payload as never);
    else if (op.kind === "update") result = await svc.update(String(op.payload.uuid), op.payload as never);
    else if (op.kind === "delete") result = await svc.delete(String(op.payload.uuid), op.payload.version as never);
    else if (op.kind === "restore") result = await svc.restore(String(op.payload.uuid), op.payload.version as never);
    else throw new Error(`unknown op kind ${op.kind}`);
    await settleEvents();
    const events = await captureFixtureEvents(provider);
    await purgeFixtureEvents();
    return {
      kind: "returned",
      result: projectRow(result),
      events: events.map((e) => ({ subject: e.subject, payload: projectPayload(e.payload) })),
    };
  } catch (err) {
    const e = err as Error & { code?: string };
    await settleEvents().catch(() => undefined);
    const events = await captureFixtureEvents(provider).catch(() => []);
    await purgeFixtureEvents();
    return {
      kind: "thrown",
      error: `${e.name}: ${e.message}`,
      error_code: e.code ?? null,
      events: events.map((x) => ({ subject: x.subject, payload: projectPayload(x.payload) })),
    };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${WRITE_SCHEMA}" CASCADE`);
  }
}
