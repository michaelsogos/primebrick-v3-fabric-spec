/** boot-orchestration contract — END-USER specification (W18d). A consumer
 * service booting through createMicroservice either joins the fabric with the
 * exact orchestration contract — ordering, health, registration, degraded
 * gating, remediation, shutdown — or fails loud at construction. Measured
 * black-box: live subprocess boot, real loopback HTTP probes, fixture-broker
 * wire capture. Never the mechanism, always the result as the platform sees
 * it. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
const GOLDEN = "golden/boot-orchestration/vectors.json";
function load(p: string) {
  return JSON.parse(readFileSync(p, "utf8"));
}
describe("boot orchestration — createMicroservice black-box contract", () => {
  test("golden carries the five contractual cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = load(GOLDEN).cases.map((c: { id: string }) => c.id);
    for (const id of [
      "happy/boot-happy",
      "happy/graceful-shutdown",
      "happy/boot-degraded-migration",
      "happy/migration-remediation-unlatches-onready",
      "construction/unbranded-route-handler-rejected",
    ])
      expect(ids).toContain(id);
  });
  for (const [lang, path] of [
    ["typescript", "harness/out/report-boot-orchestration-ts.json"],
    ["python", "harness/out/report-boot-orchestration-py.json"],
  ] as const) {
    test(`${lang} oracle measured green`, () => {
      const r = load(path);
      expect(r.totals).toEqual({ pass: 5, fail: 0 });
      for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
    });
  }
  test("boot ordering is exact: dal before migration before config before auth, onReady once", () => {
    const v = load(GOLDEN);
    const happy = v.cases.find((c: { id: string }) => c.id === "happy/boot-happy").outcome;
    expect(happy.trace).toEqual(["dal:init", "config:findAll", "auth:load", "onready#1"]);
    expect(happy.onready_count).toBe(1);
    const degraded = v.cases.find((c: { id: string }) => c.id === "happy/boot-degraded-migration").outcome;
    expect(degraded.trace[1]).toBe("migration:run#1");
    expect(degraded.trace.indexOf("migration:run#1")).toBeLessThan(degraded.trace.indexOf("config:findAll"));
  });
  test("health is public and exact; domain probe served on clean boot", () => {
    const v = load(GOLDEN);
    const happy = v.cases.find((c: { id: string }) => c.id === "happy/boot-happy").outcome;
    expect(happy.probes.health.status).toBe(200);
    expect(happy.probes.health.body.ok).toBe(true);
    expect(happy.probes.health.body.checks).toEqual({ db: { ok: true }, nats: { ok: true } });
    expect(happy.probes.ping_initial.status).toBe(200);
    expect(happy.probes.ping_initial.body).toEqual({ pong: "abc" });
  });
  test("registration carries auto-declared entities and events exactly", () => {
    const v = load(GOLDEN);
    const happy = v.cases.find((c: { id: string }) => c.id === "happy/boot-happy").outcome;
    expect(happy.register_payload.code).toBe("bootfixture");
    expect(happy.register_payload.endpoint_keys).toEqual(["entities", "events", "health", "ping"]);
    expect(happy.register_payload.entities).toEqual(["fixture_item"]);
    expect(happy.register_payload.event_subjects).toEqual(["events.bootfixture.fixture_item.>"]);
  });
  test("degraded migration: domain traffic walled 503 problem+json, heartbeat reports honest failure", () => {
    const v = load(GOLDEN);
    const degraded = v.cases.find((c: { id: string }) => c.id === "happy/boot-degraded-migration").outcome;
    expect(degraded.probes.ping_initial.status).toBe(503);
    expect(degraded.probes.ping_initial.content_type).toBe("application/problem+json");
    expect(degraded.probes.ping_initial.body.internal_code).toBe("DB_MIGRATION_FAILED");
    expect(degraded.probes.health.status).toBe(200);
    expect(degraded.heartbeat_health.db_migration.ok).toBe(false);
    expect(degraded.heartbeat_health.db_migration.error).toBe("fixture-critical-failure");
    expect(degraded.onready_count).toBe(0);
  });
  test("remediation unlatches memoized onReady exactly once, gate reopens", () => {
    const v = load(GOLDEN);
    const rem = v.cases.find((c: { id: string }) => c.id === "happy/migration-remediation-unlatches-onready").outcome;
    expect(rem.probes.ping_after_recovery.status).toBe(200);
    expect(rem.onready_count).toBe(1);
    expect(rem.trace).toContain("onready#1");
    expect(rem.trace.indexOf("migration:run#2")).toBeLessThan(rem.trace.indexOf("onready#1"));
    expect(rem.heartbeat_health.db_migration.ok).toBe(true);
  });
  test("graceful shutdown: exit 143, cleanup trace complete with dal:close terminal", () => {
    const v = load(GOLDEN);
    const sd = v.cases.find((c: { id: string }) => c.id === "happy/graceful-shutdown").outcome;
    expect(sd.exit_code).toBe(143);
    expect(sd.trace[sd.trace.length - 1]).toBe("dal:close");
    expect(sd.trace).toEqual(["dal:init", "config:findAll", "auth:load", "onready#1", "dal:close"]);
  });
  test("unbranded route handler rejected at construction with exact error", () => {
    const v = load(GOLDEN);
    const bad = v.cases.find((c: { id: string }) => c.id === "construction/unbranded-route-handler-rejected").outcome;
    expect(bad.boot_error).toBe(
      "composeRouteHandlers: every handler must be produced by an approved factory (makeRpcRouter / makeOpenApiHandler / composeRouteHandlers). Arbitrary route functions are rejected — migrate the route to an RpcRoute declaration.",
    );
    expect(bad.trace).toEqual(["dal:init", "config:findAll", "auth:load"]);
    expect(bad.register_payload).toBeNull();
  });
  test("matrix wires both languages", () => {
    const row = readFileSync("compliance/matrix.md", "utf8")
      .split(String.fromCharCode(10))
      .find((l) => l.startsWith("| boot-orchestration"));
    expect(row).toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
