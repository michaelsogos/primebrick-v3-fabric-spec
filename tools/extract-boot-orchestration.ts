/** extract-boot-orchestration — regenerate golden from TS reference boot runs. */
import { mkdirSync, writeFileSync } from "node:fs";
import { executeBootScenario } from "./boot-orchestration-fixture.js";
const CASES: [string, string][] = [
  ["happy", "boot-happy"],
  ["happy", "graceful-shutdown"],
  ["happy", "boot-degraded-migration"],
  ["happy", "migration-remediation-unlatches-onready"],
  ["construction", "unbranded-route-handler-rejected"],
];
const SCENARIO_MAP: Record<string, string> = {
  "boot-happy": "boot-happy",
  "graceful-shutdown": "shutdown",
  "boot-degraded-migration": "degraded",
  "migration-remediation-unlatches-onready": "remediation",
  "unbranded-route-handler-rejected": "unbranded",
};
const cases = [];
for (const [cat, name] of CASES) {
  const input = { scenario: SCENARIO_MAP[name] };
  cases.push({ id: `${cat}/${name}`, input, outcome: await executeBootScenario(input) });
  console.log(`extracted ${name}`);
}
mkdirSync("golden/boot-orchestration", { recursive: true });
writeFileSync(
  "golden/boot-orchestration/vectors.json",
  JSON.stringify({ surface: "boot-orchestration", version: 1, cases }, null, 2) + "\n",
);
console.log(`golden written: ${cases.length} cases`);
process.exit(0);
