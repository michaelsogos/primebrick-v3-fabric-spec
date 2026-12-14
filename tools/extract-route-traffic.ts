/**
 * extract-route-traffic — regenerate golden/route-traffic-enforcement/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeTrafficScenario, type TrafficScenarioInput } from "./route-traffic-fixture.js";

interface CaseDef {
  id: string;
  input: TrafficScenarioInput;
}

const post = (body?: string, headers?: Record<string, string>) => ({ method: "POST", path: "/api/v1/login", body, headers });

const CASES: CaseDef[] = [
  {
    id: "happy/allowed-proceeds",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "allow" },
      route: { ip_only: true },
      probes: [post(JSON.stringify({ client_id: "x" }), { "content-type": "application/json" })],
    },
  },
  {
    id: "denial/429-exact-shape",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "deny", retry_after_sec: 42 },
      route: { ip_only: true },
      probes: [post(JSON.stringify({}), { "content-type": "application/json" })],
    },
  },
  {
    id: "failopen/port-throws",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "throw" },
      route: { ip_only: true },
      probes: [post(JSON.stringify({}), { "content-type": "application/json" })],
    },
  },
  {
    id: "extraction/user-key-from-json-body",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "match", deny_if: { user_key_equals: "fixture-client" } },
      route: { user_key_extractor: { kind: "body-field", field: "client_id" } },
      probes: [post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" })],
    },
  },
  {
    id: "extraction/form-body-visibility",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "match", deny_if: { user_key_equals: "form-client" } },
      route: { user_key_extractor: { kind: "body-field", field: "client_id" }, body_format: "form" },
      probes: [post("client_id=form-client&grant_type=password", { "content-type": "application/x-www-form-urlencoded" })],
    },
  },
  {
    id: "extraction/extractor-throws-ip-only",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "match", deny_if: { user_key_null: true } },
      route: { user_key_extractor: { kind: "throw" } },
      probes: [post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" })],
    },
  },
  {
    id: "extraction/body-still-reaches-handler",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "allow" },
      route: { user_key_extractor: { kind: "body-field", field: "client_id" }, echo_body: true },
      probes: [post(JSON.stringify({ client_id: "fixture-client", extra: 1 }), { "content-type": "application/json" })],
    },
  },
  {
    id: "ipkey/trusted-proxy-composite-key",
    input: {
      op_kind: "traffic_scenario",
      config: { behind_reverse_proxy: true, trusted_proxies: "127.0.0.1" },
      port: { mode: "match", deny_if: { ip_key_equals: "127.0.0.1:203.0.113.7" } },
      route: { method: "GET" },
      probes: [{ method: "GET", path: "/api/v1/login", headers: { "x-forwarded-for": "203.0.113.7" } }],
    },
  },
  {
    id: "ipkey/xff-ignored-untrusted",
    input: {
      op_kind: "traffic_scenario",
      config: { behind_reverse_proxy: true, trusted_proxies: "10.0.0.0/8" },
      port: { mode: "match", deny_if: { ip_key_equals: "127.0.0.1" } },
      route: { method: "GET" },
      probes: [{ method: "GET", path: "/api/v1/login", headers: { "x-forwarded-for": "203.0.113.7" } }],
    },
  },
  {
    id: "ipkey/xff-ignored-proxy-off",
    input: {
      op_kind: "traffic_scenario",
      config: { behind_reverse_proxy: false },
      port: { mode: "match", deny_if: { ip_key_equals: "127.0.0.1" } },
      route: { method: "GET" },
      probes: [{ method: "GET", path: "/api/v1/login", headers: { "x-forwarded-for": "203.0.113.7" } }],
    },
  },
  {
    id: "reward/success-reward-fires",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "reward-automaton" },
      route: { user_key_extractor: { kind: "body-field", field: "client_id" } },
      probes: [
        post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" }),
        post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" }),
      ],
    },
  },
  {
    id: "reward/suppressed-success-reward-false",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "reward-automaton" },
      route: { user_key_extractor: { kind: "body-field", field: "client_id" }, success_reward: false },
      probes: [
        post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" }),
        post(JSON.stringify({ client_id: "fixture-client" }), { "content-type": "application/json" }),
      ],
    },
  },
  {
    id: "class/authed-never-consumes",
    input: {
      op_kind: "traffic_scenario",
      port: { mode: "deny", retry_after_sec: 42 },
      route: { method: "GET", traffic_class: "authed" },
      probes: [{ method: "GET", path: "/api/v1/login" }],
    },
  },
  {
    id: "construction/unknown-class-throws",
    input: { op_kind: "construct", route: { traffic_class: "alien" } },
  },
  {
    id: "construction/exempt-without-reason-throws",
    input: { op_kind: "construct", route: { traffic_class: "exempt" } },
  },
  {
    id: "construction/body-capable-needs-keying-throws",
    input: { op_kind: "construct", route: { method: "POST" } },
  },
  {
    id: "construction/user-key-plus-ip-only-throws",
    input: {
      op_kind: "construct",
      route: { method: "POST", user_key_extractor: { kind: "body-field", field: "client_id" }, ip_only: true },
    },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeTrafficScenario(def.input);
    cases.push({ id: def.id, input: def.input, outcome });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/route-traffic-enforcement", { recursive: true });
  writeFileSync(
    "golden/route-traffic-enforcement/vectors.json",
    JSON.stringify({ surface: "route-traffic-enforcement", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
