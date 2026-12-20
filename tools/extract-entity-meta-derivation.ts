/**
 * extract-entity-meta-derivation — W6: golden capture of the meta-derivation
 * contract through the REAL TS derivation machinery. Pure function, no
 * volatile content: same input document → same output bytes, forever.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { deriveOutcomeFromDeclDoc, SCENARIOS } from "./entity-meta-derivation-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const cases = SCENARIOS.map((s) => ({
  id: s.id,
  input: { decl: s.decl },
  outcome: maskWriteVolatileDeep(deriveOutcomeFromDeclDoc(s.decl)),
}));

const out = {
  surface: "entity-meta-derivation",
  version: 1,
  generated_by: "extract-entity-meta-derivation.ts — real getEntityPersistenceMeta on materialized decorator classes; pure derivation, zero volatile content",
  invariants: [
    "input is the language-neutral wire-shaped declaration; output is the full persistence meta derivation",
    "bigint values carry tagged descriptors {k:bigint,v:decimal-digits} — the M1.5 frozen golden format",
    "echo-proof by construction: the declaration space is open, no constant can be served",
  ],
  cases,
};

mkdirSync("golden/entity-meta-derivation", { recursive: true });
writeFileSync("golden/entity-meta-derivation/vectors.json", JSON.stringify(out, null, 2) + "\n");
console.log(`entity-meta-derivation extracted: ${cases.length} cases`);
