/**
 * extract-authoring-parity — golden extraction for the entity-authoring-
 * parity surface. Projects the canonical meta facts of the census entities
 * through the REAL TS authoring chain and freezes them. Fully deterministic
 * by construction (no database, no clock) — re-running must be byte-identical.
 *
 *   bun tools/extract-authoring-parity.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeParityCase } from "./authoring-parity-fixture.ts";

const CASES: { id: string; entity: string }[] = [
  { id: "entity/customer-full", entity: "customer" },
  { id: "entity/apikey-audit-only", entity: "apikey" },
  { id: "entity/telemetry-plain", entity: "telemetry" },
  { id: "entity/auditless-events-off", entity: "auditless_log" },
  { id: "entity/sensitive-events-except", entity: "sensitive_record" },
  { id: "entity/orderline-foreign-key", entity: "order_line" },
  { id: "entity/contact-relation-edge", entity: "contact_relations" },
];

const out = [];
for (const c of CASES) {
  out.push({ id: c.id, input: { entity: c.entity }, outcome: await executeParityCase(c.entity) });
}
for (const c of out) console.log(`  extracted ${c.id}`);

mkdirSync("golden/entity-authoring-parity", { recursive: true });
writeFileSync(
  "golden/entity-authoring-parity/vectors.json",
  JSON.stringify({
    version: 1,
    surface: "entity-authoring-parity",
    generated_by: "tools/extract-authoring-parity.ts — extraction-generated, never hand-written",
    cases: out,
  }, null, 2) + "\n"
);
console.log(`golden/entity-authoring-parity/vectors.json — ${out.length} cases frozen`);
