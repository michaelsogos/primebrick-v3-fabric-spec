/**
 * extract-service-lifecycle — golden extraction of the service lifecycle
 * behavioral contract from the TypeScript reference implementation.
 * Runs the REAL ServiceRegistrar against live NATS with the fixture capture
 * playing the BE role. Never hand-edited output.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeLifecycleScenario, type LifecycleScenarioInput } from "./service-lifecycle-fixture.ts";
import { describeValue, maskWriteVolatileDeep } from "./write-fixture.ts";

const MINIMAL = {
  op_kind: "register",
  config: {},
} satisfies LifecycleScenarioInput;

const FULL_CONFIG = {
  endpoints: { http: "http://127.0.0.1:9999", openapi: "http://127.0.0.1:9999/api/v1/openapi.json" },
  is_default: true,
  label_key: "modules.lifecycle_spec.label",
  service_version: "9.9.9-fixture",
  name: "Lifecycle Spec Service",
  description: "fixture-declared description",
  author: "Primebrick Spec",
  github_repo_url: "https://github.com/primebrick/lifecycle-spec",
  is_behind_scaler: true,
  icon: "activity",
  icon_type: "icon",
  schemas: ["lifecycle_spec", "public"],
  capabilities_note: "capabilities/pkg identity auto-derived from package.json",
  licensing: {
    self_license: "MIT",
    state: "compliant",
    deps_total: 3,
    deps_violations: 0,
    deps_asserted: 3,
    obligations_count: 0,
  },
};

const CATALOG: Array<{ id: string; input: LifecycleScenarioInput }> = [
  { id: "register/minimal-config-shape", input: MINIMAL },
  {
    id: "register/full-config-shape",
    input: { op_kind: "register", config: FULL_CONFIG, with_health_check: true } as LifecycleScenarioInput,
  },
  {
    id: "register/no-licensing-absent-not-null",
    input: { op_kind: "register", config: { ...FULL_CONFIG, licensing: undefined }, with_health_check: true } as LifecycleScenarioInput,
  },
  {
    id: "heartbeat/payload-shape",
    input: { op_kind: "heartbeat", config: FULL_CONFIG, with_health_check: true } as LifecycleScenarioInput,
  },
  {
    id: "heartbeat/immediate-first",
    input: { op_kind: "heartbeat", config: {}, with_health_check: false } as LifecycleScenarioInput,
  },
  {
    id: "unregister/payload-shape",
    input: { op_kind: "unregister", config: { service_version: "9.9.9-fixture", is_behind_scaler: true } } as LifecycleScenarioInput,
  },
  {
    id: "gateway-online/re-register-on-beacon",
    input: { op_kind: "gateway_reconnect", config: {}, with_health_check: false } as LifecycleScenarioInput,
  },
  {
    id: "periodic-reregister/converges-without-beacon",
    input: { op_kind: "periodic_reregister", config: {}, with_health_check: false } as LifecycleScenarioInput,
  },
];

const cases = [];
for (const c of CATALOG) {
  // wire-truth encoding: ext-json revives integers as bigint — the golden
  // carries the tagged descriptors, same as every other surface.
  // post-pin the frames carry instance_id — volatile BY DESIGN (random boot
  // suffix / container id): extraction masks it like every volatile contract
  // value, the runner applies the identical rule to testee outcomes.
  const outcome = maskWriteVolatileDeep(describeValue(await executeLifecycleScenario(c.input)));
  cases.push({ id: c.id, input: { op_kind: c.input.op_kind, config: c.input.config, with_health_check: !!c.input.with_health_check }, outcome });
  console.log(`extracted ${c.id}`);
}

mkdirSync("golden/service-lifecycle", { recursive: true });
writeFileSync(
  "golden/service-lifecycle/vectors.json",
  JSON.stringify(
    {
      surface: "service-lifecycle",
      version: 1,
      generated_by: "tools/extract-service-lifecycle.ts — real ServiceRegistrar execution on the dedicated fixture NATS broker, never hand-edited",
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`golden/service-lifecycle/vectors.json — ${cases.length} cases`);
process.exit(0);
