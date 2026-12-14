/**
 * extract-route-auth-rbac — regenerate golden/route-auth-rbac/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeChainScenario, type ChainScenarioInput } from "./route-auth-rbac-fixture.js";

interface CaseDef {
  id: string;
  input: ChainScenarioInput;
}

const CASES: CaseDef[] = [
  { id: "happy/granted-permission-user-populated", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/profile" }, identity: { present: true, permissions: ["customer.read"] } } },
  { id: "deny/missing-permission-403-exact", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/profile" }, identity: { present: true, permissions: [] } } },
  { id: "deny/missing-identity-401", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/profile" }, identity: { present: false } } },
  { id: "mode/all-requires-every-permission", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/multi-all" }, identity: { present: true, permissions: ["customer.read"] } } },
  { id: "mode/all-granted-passes", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/multi-all" }, identity: { present: true, permissions: ["customer.read", "customer.write"] } } },
  { id: "mode/any-single-match-passes", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/any-of" }, identity: { present: true, permissions: ["customer.write"] } } },
  { id: "bypass/is-admin-no-permissions", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/profile" }, identity: { present: true, permissions: [], isAdmin: true } } },
  { id: "wildcard/prefix-covers-specific", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/profile" }, identity: { present: true, permissions: ["customer.*"] } } },
  { id: "sentinel/authenticated-user-passes", input: { op_kind: "http_probe", probe: { method: "GET", path: "/api/v1/secure/authed" }, identity: { present: true, permissions: [] } } },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeChainScenario(def.input);
    cases.push({ id: def.id, input: def.input, outcome });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/route-auth-rbac", { recursive: true });
  writeFileSync(
    "golden/route-auth-rbac/vectors.json",
    JSON.stringify({ surface: "route-auth-rbac", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
