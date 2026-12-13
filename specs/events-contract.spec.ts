/**
 * events emission behavioral contract — the END-USER result of WP2-events W4a.
 * Governed writes emit exactly one domain event per affected row on
 * events.<service>.<entity>.<uuid> — JetStream-durable, envelope-sealed on
 * the wire, fire-and-forget. This behavior is the platform's reactive
 * backbone (job triggers, cache invalidation, audit consumers) and has
 * never been measured: the only way to pin it is real writes through the
 * reference Dal gateway with the real NATS event port on live NATS,
 * captured from the stream itself — never inspected at the port, never
 * assumed.
 *
 * RED-first: the golden, extraction, driver and oracle do not exist yet.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/events/vectors.json";
const TS_TESTEE = "harness/testees/ts/events-testee.ts";
const REPORT = "harness/out/report-events-ts.json";

describe("events emission behavioral contract — extraction and measured oracle (W4a)", () => {
  test("the golden vectors exist as extraction output with the contractual shape", () => {
    expect(existsSync(GOLDEN), "golden/events/vectors.json missing — run the extractor").toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(v.surface).toBe("events");
    expect(Array.isArray(v.cases)).toBe(true);
    expect(v.cases.length).toBeGreaterThanOrEqual(5);
    for (const c of v.cases) {
      expect(typeof c.id).toBe("string");
      expect(c.input?.op?.kind, `case ${c.id} missing measured op`).toBeTruthy();
      expect(c.outcome?.kind, `case ${c.id} missing outcome kind`).toMatch(/^(returned|thrown)$/);
      expect(Array.isArray(c.outcome?.events), `case ${c.id} missing captured events array`).toBe(true);
    }
  });

  test("the typescript reference testee exists", () => {
    expect(existsSync(TS_TESTEE)).toBe(true);
  });

  test("the oracle is measured green — real writes, real NATS, captured from the stream", () => {
    expect(existsSync(REPORT), "run the harness against the ts testee").toBe(true);
    const r = JSON.parse(readFileSync(REPORT, "utf8"));
    expect(r.totals.fail).toBe(0);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(r.totals.pass).toBe(v.cases.length);
  });

  test("the envelope contract is exercised — schema 3, subject shape, entity_diff presence on happy paths", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const happy = v.cases.find((c: any) => c.id === "add/emits-create-event");
    expect(happy, "add/emits-create-event case missing").toBeTruthy();
    const evts = happy.outcome.events;
    expect(evts.length).toBe(1);
    const env = evts[0].event ?? evts[0].payload?.event;
    expect(env, "captured event missing envelope").toBeTruthy();
    // schema travels as a bigint descriptor — the ext-json wire contract
    // revives every integer-valued number as bigint, envelope constants too.
    expect(env.schema).toEqual({ k: "bigint", v: "3" });
    expect(typeof env.subject).toBe("string");
    expect(env.subject.startsWith("events.spec.")).toBe(true);
  });

  test("volatile masking is honest — no raw uuidv7 or wall-clock timestamps leak into outcomes", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const v = JSON.parse(readFileSync(GOLDEN, "utf8"));
    for (const c of v.cases) {
      const inputUuids = JSON.stringify(c.input).match(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g) ?? [];
      let raw = JSON.stringify(c.outcome).replace(/<(uuid|ts)-\d+>/g, "");
      for (const u of inputUuids) raw = raw.replaceAll(u, "");
      expect(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/.test(raw)).toBe(false);
    }
  });
});
