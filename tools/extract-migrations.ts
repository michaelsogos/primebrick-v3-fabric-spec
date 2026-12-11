/**
 * extract-migrations — M2.5: golden capture of migration-engine outcomes
 * through the REAL `runMigrations` against the dev-machine live PG.
 *
 * M2.6 rework: every case input is now a COMPLETE, self-contained scenario
 * (golden-format §6.7) — arrange_runs + the measured run, patch file content
 * embedded verbatim. The golden is re-executable by any port without reading
 * this extractor (same replayability gap class as §16.9, fixed in M2.1/M2.3).
 * Execution machinery lives in ./migrations-fixture.ts — the ONE shared path
 * this extractor and the TS reference testee both use.
 *
 * The surface is behavioral-on-real-DB by definition (census §24.2): atomicity,
 * advisory locks, registry state and refusal behavior are DB-interaction
 * semantics. The env is the same DATABASE_URL the dal suite uses.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeScenario, makePool, maskMigVolatileDeep, type Scenario } from "./migrations-fixture.ts";

// ── deterministic fixture DDL — fully qualified ─────────────────────────────
const ddl = (table: string) => `CREATE TABLE "fabric_spec_mig".${table} (id int PRIMARY KEY, note text);`;
const patch = (name: string, sql: string, signed_sql?: string) => ({ name, sql, ...(signed_sql !== undefined ? { signed_sql } : {}) });

const ALPHA = patch("001_create_alpha", ddl("alpha"));
const BETA = patch("002_create_beta", ddl("beta"));
const GAMMA = patch("003_create_gamma", ddl("gamma"));
const REVIEWED = patch("002_reviewed_change", `-- pb:requires-review\n${ddl("reviewed")}`);
const BROKEN = patch("002_broken_sql", "THIS IS NOT VALID SQL;");
const FRESH3 = { patches: [ALPHA, BETA, GAMMA], manifest: "valid" as const, options: { firstBoot: true } };

const CASES: { id: string; input: Scenario }[] = [
  { id: "apply/fresh-boot", input: { scenario: [FRESH3] } },
  { id: "apply/idempotent-rerun", input: { scenario: [FRESH3, { ...FRESH3, options: {} }] } },
  {
    id: "tamper/immutable-registered-patch",
    // patch 001 altered after registration, manifest honestly re-signed to
    // match — the provenance gate passes, the immutability guard must fire
    input: {
      scenario: [
        FRESH3,
        {
          patches: [patch("001_create_alpha", `${ddl("alpha")}
-- tampered after registration
`), BETA, GAMMA],
          manifest: "valid",
          options: {},
        },
      ],
    },
  },
  {
    id: "gate/requires-review-pending",
    input: { scenario: [{ patches: [ALPHA, REVIEWED], manifest: "valid", options: { firstBoot: true } }] },
  },
  {
    id: "gate/requires-review-approved",
    input: {
      scenario: [
        { patches: [ALPHA, REVIEWED], manifest: "valid", options: { firstBoot: true } },
        { patches: [ALPHA, REVIEWED], manifest: "valid", options: { approvedReviews: ["002_reviewed_change"] } },
      ],
    },
  },
  {
    id: "failure/atomic-rollback",
    input: { scenario: [{ patches: [ALPHA, BROKEN, GAMMA], manifest: "valid", options: { firstBoot: true } }] },
  },
  {
    id: "guard/first-boot-refusal",
    input: { scenario: [{ patches: [ALPHA], manifest: "valid", options: {} }] },
  },
  {
    id: "guard/empty-registry-incomplete",
    // bootstrap an EMPTY registry (firstBoot + zero patches), then run without
    // opt-in → incomplete-materialization refusal
    input: {
      scenario: [
        { patches: [], manifest: "absent", options: { firstBoot: true } },
        { patches: [ALPHA], manifest: "valid", options: {} },
      ],
    },
  },
  {
    id: "tamper/manifest-sha-mismatch",
    // patch file mutated after manifest signing — content sha ≠ manifest
    // (signed_sql carries the pre-mutation content the manifest covers)
    input: {
      scenario: [
        {
          patches: [patch("001_create_alpha", `${ddl("alpha")}
-- unsigned mutation
`, ddl("alpha"))],
          manifest: "valid",
          options: { firstBoot: true },
        },
      ],
    },
  },
  {
    id: "tamper/manifest-missing",
    input: { scenario: [{ patches: [ALPHA], manifest: "absent", options: { firstBoot: true } }] },
  },
  {
    id: "check/pending-not-applied",
    input: {
      seed_config_mode: "check",
      scenario: [{ patches: [ALPHA], manifest: "valid", options: { firstBoot: true } }],
    },
  },
];

const pool = makePool();

async function main() {
  const cases: unknown[] = [];
  for (const c of CASES) {
    const outcome = maskMigVolatileDeep(await executeScenario(pool, c.input));
    cases.push({ id: c.id, input: c.input, outcome });
    console.log(`  ${c.id} → ${(outcome as { kind: string }).kind}`);
  }
  await pool.end();

  mkdirSync("golden/migrations", { recursive: true });
  const golden = {
    surface: "migration-outcomes",
    version: 1,
    generated_by: "extract-migrations.ts — real runMigrations on dev-machine live PG, fixture schema fabric_spec_mig reset per case; every case input is a self-contained re-executable scenario; outcomes projected without stamps",
    invariants: [
      "extraction env is the documented dev-machine PG (same DATABASE_URL as the dal suite) — the surface is behavioral-on-real-DB by definition",
      "PG error texts are pinned to the env major version (PG 18.x at capture time)",
      "registry projection excludes duration_ms/applied_at/updated_at/signed_key_id — engine stamps, never contract",
      "fixture key material is per-run scaffolding, never captured, labeled fake",
      "thrown outcomes carry the exact engine error message — securityEvents never escape a throw by engine design",
      "input.scenario is complete per case: seed_config_mode, arrange_runs in order, then the measured run — a port never reads the extractor to replay it",
      "patch content is the full file bytes; signed_content diverging from content encodes a manifest signed for pre-mutation content",
    ],
    cases,
  };
  writeFileSync("golden/migrations/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`migrations extracted: cases=${cases.length}`);
}

main().catch(async (err) => {
  console.error("extract-migrations failed:", err instanceof Error ? err.message : err);
  await pool.end().catch(() => {});
  process.exit(1);
});
