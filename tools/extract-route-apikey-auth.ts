/**
 * extract-route-apikey-auth — regenerate golden/route-apikey-auth/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeApiKeyScenario, type ApiKeyScenarioInput } from "./route-apikey-auth-fixture.js";

interface CaseDef {
  id: string;
  input: ApiKeyScenarioInput;
}

const PATH = "/api/v1/s2s/data";
const probe = { method: "GET", path: PATH };

const CASES: CaseDef[] = [
  { id: "happy/apikey-format-user-resolved", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_valid" } },
  { id: "happy/bearer-pbk-format-equivalent", input: { op_kind: "http_probe", probe, authorization: "Bearer pbk_fixture_valid" } },
  { id: "deny/bearer-non-pbk-missing", input: { op_kind: "http_probe", probe, authorization: "Bearer not-a-pbk-key" } },
  { id: "deny/missing-authorization-header", input: { op_kind: "http_probe", probe } },
  { id: "deny/unknown-key-invalid", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_unknown" } },
  { id: "deny/inactive-key", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_inactive" } },
  { id: "deny/expired-key", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_expired" } },
  { id: "happy/system-key-rbac-bypass", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_system" } },
  { id: "deny/valid-key-insufficient-permissions", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_noperm" } },
  { id: "deny/port-missing-500", input: { op_kind: "http_probe", probe, authorization: "ApiKey pbk_fixture_valid", port_mode: "null" } },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeApiKeyScenario(def.input);
    cases.push({ id: def.id, input: def.input, outcome });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/route-apikey-auth", { recursive: true });
  writeFileSync(
    "golden/route-apikey-auth/vectors.json",
    JSON.stringify({ surface: "route-apikey-auth", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
