/**
 * extract-entity-meta-merge — golden extraction of the wire-meta MERGE
 * contract (W1 surface): input (authored UX fragment, fixture entity
 * declaration), output merged meta. Pure function — no live PG.
 * Golden files are extraction OUTPUT — never hand-edited.
 *
 * This surface REPLACES the circular entity-meta measurement: what is
 * measured here is the transformation, never a frozen constant.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeMergeScenario, FRAG, type MergeScenario } from "./meta-merge-fixture.ts";

const CASES: { id: string; scenario: MergeScenario }[] = [
  // ── the canonical merge: three authored domain columns, infrastructure
  // auto-derived (audit band/uuid/version never authored). ────────────────
  { id: "merge/canonical-audit-family", scenario: { entity: "merge_item", authored: FRAG.basic() } },
  // ── authored default override: the legal channel — derived never stomps.
  {
    id: "merge/authored-default-override",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "note", label_key: "fixture.entities.merge_item.fields.note", type: "text", order: 20 },
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 30, default: false },
        ],
      },
    },
  },
  // ── hidden opt-out: the column disappears entirely from the wire meta.
  {
    id: "merge/hidden-opt-out",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "note", label_key: "fixture.entities.merge_item.fields.note", type: "text", order: 20, hidden: true },
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 30 },
        ],
      },
    },
  },
  // ── unknown authored column: what does the merge do with a key that has
  // no physical column? (drift channel — measured, never assumed). ────────
  {
    id: "merge/unknown-column-key",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "ghost", label_key: "fixture.entities.merge_item.fields.ghost", type: "text", order: 15 },
        ],
      },
    },
  },
  // ── nullable authoring mismatch: authored says nothing, class facts win. ─
  {
    id: "merge/order-rearranged",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 5 },
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 40 },
        ],
      },
    },
  },
];

const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const outcome = executeMergeScenario(c.scenario);
  out.push({ id: c.id, input: c.scenario, outcome });
  console.log(`${outcome.kind === "returned" ? "ok" : "THROWN"} ${c.id}`);
}

mkdirSync("golden/entity-meta-merge", { recursive: true });
writeFileSync(
  "golden/entity-meta-merge/vectors.json",
  JSON.stringify(
    {
      surface: "entity-meta-merge",
      version: 1,
      generated_by:
        "extract-entity-meta-merge.ts — pure merge chain: authored UX fragment × fixture entity class → withColumnConstraints output; positional volatile masking",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/entity-meta-merge/vectors.json — ${out.length} cases`);
