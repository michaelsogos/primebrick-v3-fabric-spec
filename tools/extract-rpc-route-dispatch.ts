/**
 * extract-rpc-route-dispatch — regenerate golden/rpc-route-dispatch/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand: contract evolution = reference change + re-extraction.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeDispatchScenario, type DispatchScenarioInput } from "./rpc-route-dispatch-fixture.js";

interface CaseDef {
  id: string;
  input: DispatchScenarioInput;
}

const CASES: CaseDef[] = [
  { id: "match/params-extraction", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/things/abc-123/probe?q=hello" } } },
  { id: "match/method-mismatch-405", input: { op_kind: "http_probe", probe: { method: "PUT", path: "/api/v1/things/abc-123/probe" } } },
  { id: "match/no-path-fallthrough", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/nowhere" } } },
  { id: "success/object-envelope", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/envelope/object" } } },
  { id: "success/null-result-literal-null", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/envelope/null" } } },
  { id: "success/control-redirect", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/control/redirect" } } },
  { id: "success/control-response-custom", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/control/response" } } },
  { id: "validation/issues-normalization", input: { op_kind: "http_probe", probe: { method: "POST", path: "/api/v1/validate/issues", headers: { "content-type": "application/json" }, body: "{}" } } },
  { id: "validation/plain-error", input: { op_kind: "http_probe", probe: { method: "POST", path: "/api/v1/validate/plain", headers: { "content-type": "application/json" }, body: "{}" } } },
  { id: "error/auth-error-passthrough", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/crash/auth" } } },
  { id: "error/rbac-denied-exact", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/crash/rbac" } } },
  { id: "construction/no-permissions-throws", input: { op_kind: "construction", construction: "no-permissions" } },
  { id: "construction/mfa-non-user-throws", input: { op_kind: "construction", construction: "mfa-non-user" } },
  // trailing wildcard `:file*` — the compilePath semantics the module-assets
  // serving stands on: multi-segment capture, single segment, zero segments
  // (the wildcard is optional), the not-last construction error.
  { id: "match/wildcard-multi-segment", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/assets/css/themes/dark.css" } } },
  { id: "match/wildcard-single-segment", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/assets/photo.png" } } },
  { id: "match/wildcard-zero-segments", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/assets" } } },
  { id: "match/wildcard-trailing-slash", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/assets/" } } },
  { id: "construction/wildcard-not-last-throws", input: { op_kind: "construction", construction: "wildcard-not-last" } },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeDispatchScenario(def.input);
    cases.push({ id: def.id, input: def.input, outcome });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/rpc-route-dispatch", { recursive: true });
  writeFileSync(
    "golden/rpc-route-dispatch/vectors.json",
    JSON.stringify({ surface: "rpc-route-dispatch", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
