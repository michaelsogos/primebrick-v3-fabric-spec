/**
 * extract-schema-diff-evolution — residual root 17: golden capture of the
 * schema-diff EVOLUTION plane through the REAL pipeline. Pure function:
 * synthetic database snapshot documents make the diff deterministic by
 * construction; the volatile generatedAt stamp is normalized to a constant
 * inside the fixture — same input documents → same output bytes, forever.
 *
 * Dual observables per case: the diff judgment (JSON, machine-consumed by
 * db:check) AND the emitted patch bytes (SQL, machine-consumed by the
 * migrations engine) — the two things that must never drift across languages.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { evolvePatchFromScenario, SCENARIOS } from "./schema-diff-evolution-fixture.ts";

const cases = SCENARIOS.map((s) => ({
  id: s.id,
  input: s.input,
  outcome: evolvePatchFromScenario(s.input),
}));

const out = {
  surface: "schema-diff-evolution",
  version: 1,
  generated_by: "extract-schema-diff-evolution.ts — real buildEntitySnapshot/compareSnapshots/buildSqlPatchFromMetaDiff on materialized decorator classes against synthetic database snapshot documents; generatedAt normalized, zero volatile content",
  invariants: [
    "input is the language-neutral wire-shaped declaration set plus a synthetic database snapshot (pg_catalog-flavored JSON, never a live database); output is the exact diff outcome and SQL patch bytes the production pipeline emits",
    "evolution plane: the database snapshot is NON-empty by construction — the creation plane is censused upstream in schema-ddl-generation",
    "the rename-ambiguity human gate is contract: ambiguous candidates surface userReviewRequired and the onlyIn* column lists stay unresolved — no language may auto-resolve what the reference gates",
    "echo-proof by construction: the declaration × snapshot space is open, no constant can be served",
  ],
  cases,
};

mkdirSync("golden/schema-diff-evolution", { recursive: true });
writeFileSync("golden/schema-diff-evolution/vectors.json", JSON.stringify(out, null, 2) + "\n");
console.log(`schema-diff-evolution extracted: ${cases.length} cases`);
