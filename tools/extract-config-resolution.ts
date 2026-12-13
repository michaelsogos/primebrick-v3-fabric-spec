/**
 * extract-config-resolution — golden extraction of the config resolution
 * behavioral contract from the TypeScript reference implementation.
 * Runs the REAL ConfigLoader / fetchSharedConfig / subscribeConfigChanged
 * against the fixture broker with the REAL subscribeSharedConfig responder
 * playing the BE role. Never hand-edited output.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeConfigScenario, FIXTURE_SHARED_CONFIG, type ConfigScenarioInput } from "./config-resolution-fixture.ts";

const LOADER_ROWS = [
  { key: "nats_url", value: "nats://127.0.0.1:4229" },
  { key: "nullable_key", value: null },
  { key: "empty_key", value: "" },
];

const CATALOG: Array<{ id: string; input: ConfigScenarioInput }> = [
  {
    id: "loader/get-hit-null-and-missing",
    input: { op_kind: "loader_get", rows: LOADER_ROWS },
  },
  {
    id: "loader/get-before-load-throws",
    input: { op_kind: "loader_preload_error" },
  },
  {
    id: "loader/require-missing-null-empty",
    input: {
      op_kind: "loader_require",
      rows: [
        { key: "present_key", value: "present-value" },
        { key: "null_key", value: null },
        { key: "empty_key", value: "" },
      ],
    },
  },
  {
    id: "loader/typed-converters",
    input: { op_kind: "loader_typed", rows: [{ key: "http_port", value: "3042" }] },
  },
  {
    id: "loader/invalidate-reload-sees-new-values",
    input: {
      op_kind: "loader_invalidate",
      rows: [{ key: "mutable_key", value: "v1-value" }],
      rows_after: [{ key: "mutable_key", value: "v2-value" }],
    },
  },
  // ORDERING CONTRACT (fixture header): no-responder before timeout before
  // happy-path — the no-responder case requires zero config.get subscribers.
  {
    id: "shared-config/no-responder-degrades-to-empty",
    input: { op_kind: "fetch_shared", responder_mode: "none" },
  },
  {
    id: "shared-config/timeout-degrades-to-empty",
    input: { op_kind: "fetch_shared", responder_mode: "silent" },
  },
  {
    id: "shared-config/happy-path-wire-and-shape",
    input: { op_kind: "fetch_shared", responder_mode: "real" },
  },
  {
    id: "config-changed/broadcast-payload-shape",
    input: { op_kind: "config_changed", keys: ["telemetry", "redis_url"] },
  },
];

const cases = [];
for (const c of CATALOG) {
  const outcome = await executeConfigScenario(c.input);
  cases.push({ id: c.id, input: c.input, outcome });
  console.log(`extracted ${c.id}`);
}

mkdirSync("golden/config-resolution", { recursive: true });
writeFileSync(
  "golden/config-resolution/vectors.json",
  JSON.stringify(
    {
      surface: "config-resolution",
      version: 1,
      generated_by: "tools/extract-config-resolution.ts — real ConfigLoader/fetchSharedConfig/subscribeConfigChanged execution on the dedicated fixture NATS broker, never hand-edited",
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`golden/config-resolution/vectors.json — ${cases.length} cases`);
process.exit(0);
