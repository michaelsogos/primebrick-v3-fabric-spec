/**
 * migrations-fixture — the ONE shared scenario-execution path for migration
 * outcomes. Used by BOTH the golden extractor (tools/extract-migrations.ts)
 * and the TS reference testee (harness/testees/ts/migrations-testee.ts):
 * if the two paths diverge, calibration fails — drift is condemned by
 * construction. Native ports never read this file: they reimplement the
 * scenario contract documented in harness/testee-protocol.md.
 *
 * A scenario is the COMPLETE, self-contained arrangement of one measured
 * engine run (M2.6 replayability rework — same gap class as §16.9):
 *
 *   scenario = {
 *     seed_config_mode?: "check",        // config_entries seeding, once
 *     (array form — see Scenario below)        
 *     run: RunSpec,                      // the measured run
 *   }
 *   RunSpec = {
 *     patches: { name, content, signed_content? }[],   // full file content;
 *     //   signed_content defaults to content — divergence encodes a
 *     //   manifest signed for pre-mutation content (sha-mismatch vector)
 *     manifest: "valid" | "absent",
 *     options: { firstBoot?, approvedReviews? },
 *   }
 *
 * Determinism is by construction: the fixture schema is DROPped per case,
 * patch shas derive from fixed content, the ed25519 keypair is per-run
 * scaffolding never captured. The capture projection (stamps excluded) is
 * the contractual outcome shape of golden-format §6.7 — it defines WHAT the
 * outcome is; it is never a judgement.
 */
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { runMigrations, signManifest } from "../../primebrick-dal-v3/dist/migrations/index.js";
import { sha256Hex, normalizePatchEol } from "../../primebrick-dal-v3/dist/schema-diff/patch-naming.js";

export const MIG_SCHEMA = "fabric_spec_mig";
export const MIG_ACTOR = "fixture-actor";

export interface PatchSpec {
  name: string;
  sql: string;
  signed_sql?: string;
}
export interface RunSpec {
  patches: PatchSpec[];
  manifest: "valid" | "absent";
  options: { firstBoot?: boolean; approvedReviews?: string[] };
}
/** The replayable case input (golden-format §6.7): scenario is the ordered
 *  run sequence — all entries but the LAST are state arrangement, the last
 *  is the measured run. seed_config_mode seeds config_entries once. */
export interface Scenario {
  scenario: RunSpec[];
  seed_config_mode?: "check";
}

// ── env: the same DATABASE_URL the dal suite uses — the surface is
// behavioral-on-real-DB by definition (census §24.2) ─────────────────────────
export function migrationsConnectionString(): string {
  const envText = readFileSync("../primebrick-dal-v3/.env", "utf8");
  const urlMatch = envText.match(/DATABASE_URL\s*=\s*(\S+)/);
  if (!urlMatch) throw new Error("DATABASE_URL missing in primebrick-dal-v3/.env — fixture env undocumented");
  return urlMatch[1]!.trim().replace(/^["']|["']$/g, "");
}

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: migrationsConnectionString(), max: 2 });
}

export async function resetMigSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${MIG_SCHEMA}" CASCADE`);
}

async function projectRegistry(pool: pg.Pool): Promise<unknown[]> {
  const r = await pool
    .query(`SELECT patch_name, status, attempts, atomic, error FROM "${MIG_SCHEMA}".primebrick_database_patches ORDER BY patch_name`)
    .catch(() => ({ rows: [] as never[] }));
  return r.rows.map((row) => ({
    patch_name: row.patch_name,
    status: row.status,
    attempts: row.attempts,
    atomic: row.atomic,
    ...(row.error ? { error: row.error } : {}),
  }));
}

function projectResult(res: Record<string, unknown>): Record<string, unknown> {
  return {
    mode: res.mode,
    degraded: res.degraded,
    applied: res.applied,
    failed: (res.failed as { patch_name: string; error: string }[]).map((f) => ({ patch_name: f.patch_name, error: f.error })),
    pendingReview: res.pendingReview,
    skipped: res.skipped,
    securityEvents: res.securityEvents,
    ...(res.nextMode !== undefined ? { nextMode: res.nextMode } : {}),
  };
}

/** Materialize one run spec into the fixture db-meta dir: patch files +
 *  manifest per spec. signed_content divergence encodes the stale-manifest
 *  vector honestly — the signature covers pre-mutation content. */
async function materializeRun(spec: RunSpec, dir: string, patchesDir: string, key: { pub: string; priv: string }): Promise<void> {
  for (const p of spec.patches) writeFileSync(join(patchesDir, `${p.name}.sql`), p.sql);
  if (spec.manifest === "valid") {
    const patches: Record<string, string> = {};
    for (const p of spec.patches) patches[p.name] = sha256Hex(normalizePatchEol(p.signed_sql ?? p.sql));
    const manifest = await signManifest(
      { version: 1 as const, key_id: "fixture-release-key", issued_at: "2025-01-01T00:00:00.000Z", patches },
      key.priv,
    );
    writeFileSync(join(dir, "MANIFEST.json"), JSON.stringify(manifest, null, 2));
    writeFileSync(
      join(dir, "keys.json"),
      JSON.stringify([{ key_id: "fixture-release-key", algo: "ed25519", public_key: key.pub, trust: "release" }]),
    );
  } else {
    for (const f of ["MANIFEST.json", "keys.json"]) {
      const p = join(dir, f);
      if (existsSync(p)) rmSync(p);
    }
  }
}

async function executeRun(pool: pg.Pool, spec: RunSpec, dir: string, patchesDir: string): Promise<Record<string, unknown>> {
  try {
    const res = await runMigrations({
      pool: pool as never,
      schema: MIG_SCHEMA,
      patchesDir,
      actor: MIG_ACTOR,
      firstBoot: spec.options.firstBoot,
      approvedReviews: spec.options.approvedReviews,
    } as never);
    return { kind: "returned", result: projectResult(res as never), registry: await projectRegistry(pool) };
  } catch (err) {
    return {
      kind: "thrown",
      error: err instanceof Error ? err.message : String(err),
      registry: await projectRegistry(pool),
    };
  }
}

/**
 * executeScenario — arrange the complete declared state and execute the ONE
 * measured run. Returns the raw captured outcome; the db-meta tmp path is
 * embedded raw in engine messages — masking to <dbmeta-dir> is the documented
 * runner-side rule (§6.7), never applied here.
 */
export async function executeScenario(pool: pg.Pool, scenario: Scenario): Promise<Record<string, unknown>> {
  await resetMigSchema(pool);
  if (scenario.seed_config_mode === "check") {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${MIG_SCHEMA}"`);
    await pool.query(`CREATE TABLE "${MIG_SCHEMA}".config_entries (key text PRIMARY KEY, value text NOT NULL)`);
    await pool.query(`INSERT INTO "${MIG_SCHEMA}".config_entries (key, value) VALUES ('db_migration.mode', 'check')`);
  }
  const dir = mkdtempSync(join(tmpdir(), "fabric-mig-"));
  const patchesDir = join(dir, "patches");
  mkdirSync(patchesDir, { recursive: true });
  // FIXTURE-FAKE scaffolding: per-scenario ed25519 keypair, never captured
  const kp = generateKeyPairSync("ed25519");
  const key = {
    pub: kp.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    priv: kp.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
  try {
    const runs = scenario.scenario;
    for (const spec of runs.slice(0, -1)) {
      await materializeRun(spec, dir, patchesDir, key);
      await executeRun(pool, spec, dir, patchesDir); // arrangement — outcome discarded
    }
    const measured = runs[runs.length - 1]!;
    await materializeRun(measured, dir, patchesDir, key);
    return await executeRun(pool, measured, dir, patchesDir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await resetMigSchema(pool); // leave no residue in the shared dev database
  }
}

// ── normalization (golden-format §6.7): the mkdtemp random suffix is volatile
// by construction — the db-meta path is masked to <dbmeta-dir> wherever an
// engine message embeds it. Applied by the extractor when writing the golden
// and by the RUNNER when comparing testee output — never by the testee.
// The path separator trailing the token is platform-volatile exactly like the
// random suffix (user-ratified 2026-12-16): the reference is extracted on a
// Windows host while python conformance executes in a Linux container — the
// mask absorbs the separator and normalizes it to the POSIX form, so the
// contract asserts the error-text shape, never the host's path flavor.
export function maskMigVolatileDeep(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(/[^\s"']*fabric-mig-[A-Za-z0-9_-]+([/\\])?/g, (_m, sep) => `<dbmeta-dir>${sep ? "/" : ""}`);
  }
  if (Array.isArray(value)) return value.map(maskMigVolatileDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskMigVolatileDeep(v);
    return out;
  }
  return value;
}
