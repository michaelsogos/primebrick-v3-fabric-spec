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
  const CENSUS = [
    "happy/boot-happy",
    "happy/graceful-shutdown",
    "happy/boot-degraded-migration",
    "happy/migration-remediation-unlatches-onready",
    "construction/unbranded-route-handler-rejected",
    "vault-rotation-hint/hint-matching-refresh",
    "vault-rotation-hint/hint-foreign-scope-ignored",
    "vault-rotation-hint/hint-foreign-name-ignored",
    "vault-rotation-hint/hint-loss-stays-stale",
  ];
  test("golden carries the nine contractual cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = load(GOLDEN).cases.map((c: { id: string }) => c.id);
    for (const id of CENSUS) expect(ids).toContain(id);
  });
  // Oracle semantics derive from registry/expectations.json — the governance
  // record of intent. green = the tribunal must absolve every case exactly;
  // designed-red = the implementation is a ratified pending wave: the
  // measurement must exist, must cover the full census, and the tribunal
  // MUST still be condemning (fail >= 1) — going all-green fails this oracle
  // until the expectation flips (the wave landed, governance records it).
  const pyVerdict: string = (load("registry/expectations.json") as { languages: { py: { surfaces: Record<string, { verdict: string }> } } })
    .languages.py.surfaces["boot-orchestration"].verdict;
  test("typescript oracle measured green", () => {
    const r = load("harness/out/compliance/boot-orchestration.json");
    expect(r.totals).toEqual({ pass: CENSUS.length, fail: 0 });
    for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
  });
  test("python oracle measured per declared expectation", () => {
    const r = load("harness/out/compliance/boot-orchestration.py.json");
    if (pyVerdict === "designed-red") {
      expect(r.totals.pass + r.totals.fail, "the measurement covers the full canonical census").toBe(CENSUS.length);
      expect(
        r.totals.fail,
        "designed-red must still condemn (fail >= 1) — if the conformance wave landed, flip registry/expectations.json",
      ).toBeGreaterThanOrEqual(1);
    } else {
      expect(r.totals).toEqual({ pass: CENSUS.length, fail: 0 });
      for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
    }
  });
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
  test("matrix wires both languages per declared expectation", () => {
    const row = readFileSync("compliance/matrix.md", "utf8")
      .split(String.fromCharCode(10))
      .find((l) => l.startsWith("| boot-orchestration"));
    expect(row).toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2], "ts cell green — the reference is always conformant").toBe("+");
    // designed-red publishes the measured red honestly: the cell is '-'
    // (measured, condemned), never blank — blank would mean unmeasured.
    expect(cells[3], "py cell coheres with the declared expectation").toBe(pyVerdict === "designed-red" ? "-" : "+");
  });
});
