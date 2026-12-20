/**
 * extract-schema-ddl-generation — W7.1: golden capture of the DDL emission
 * contract through the REAL schema-diff pipeline. Pure function: the empty
 * synthetic database snapshot makes emission deterministic by construction;
 * the volatile generatedAt stamp is normalized to a constant inside the
 * fixture — same input documents → same output bytes, forever.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { emitPatchFromDecls, SCENARIOS } from "./schema-ddl-generation-fixture.ts";

const cases = SCENARIOS.map((s) => ({
  id: s.id,
  input: s.input,
  outcome: emitPatchFromDecls(s.input),
}));

const out = {
  surface: "schema-ddl-generation",
  version: 1,
  generated_by: "extract-schema-ddl-generation.ts — real buildEntitySnapshot/compareSnapshots/buildSqlPatchFromMetaDiff on materialized decorator classes against the synthetic empty database; generatedAt normalized, zero volatile content",
  invariants: [
    "input is the language-neutral wire-shaped declaration set; output is the exact SQL patch bytes the production pipeline emits",
    "creation plane only: invalid declarations never reach this surface — refusals are censused upstream in entity-meta-derivation",
    "echo-proof by construction: the declaration space is open, no constant can be served",
  ],
  cases,
};

mkdirSync("golden/schema-ddl-generation", { recursive: true });
writeFileSync("golden/schema-ddl-generation/vectors.json", JSON.stringify(out, null, 2) + "\n");
console.log(`schema-ddl-generation extracted: ${cases.length} cases`);
