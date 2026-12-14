/** extract-service-routes-composition — regenerate the golden from the TS reference. */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeServiceRoutesScenario, type ServiceRoutesScenarioInput } from "./service-routes-fixture.js";

const PROBES = [
  { method: "GET", path: "/api/v1/entities/fixture_item/meta" },
  { method: "POST", path: "/api/v1/actions/fixture-items/u-1/review", body: { note: "check" } },
  { method: "GET", path: "/api/v1/actions/fixture-ping/abc" },
  { method: "GET", path: "/api/v1/openapi.json" },
];
const CASES: { id: string; input: ServiceRoutesScenarioInput }[] = [
  { id: "happy/composed-service-end-user-surface", input: { op_kind: "service_scenario", probes: PROBES } },
  { id: "happy/cta-authored-override-merge", input: { op_kind: "service_scenario", authored_cta_override: true, probes: PROBES.slice(0, 1) } },
  { id: "construction/entity-op-unknown-entity-throws", input: { op_kind: "construct", construction: "unknown-entity" } },
  { id: "construction/duplicate-custom-op-throws", input: { op_kind: "construct", construction: "duplicate-op" } },
  { id: "construction/cta-without-backing-route-throws", input: { op_kind: "construct", construction: "cta-without-route" } },
  { id: "construction/invalid-cta-chrome-throws", input: { op_kind: "construct", construction: "invalid-chrome" } },
];
const cases = [];
for (const def of CASES) {
  const outcome = await executeServiceRoutesScenario(def.input);
  cases.push({ id: def.id, input: def.input, outcome });
  console.log(`extracted ${def.id}`);
}
mkdirSync("golden/service-routes-composition", { recursive: true });
writeFileSync("golden/service-routes-composition/vectors.json", JSON.stringify({ surface: "service-routes-composition", version: 1, cases }, null, 2) + "\n");
console.log(`golden written: ${cases.length} cases`);
