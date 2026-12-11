/**
 * extract-migrations — M2.5: golden capture of migration-engine outcomes
 * through the REAL `runMigrations` against the dev-machine live PG.
 *
 * This is the one surface that is behavioral-on-real-DB by definition
 * (census §24.2): atomicity, advisory locks, registry state and refusal
 * behavior are DB-interaction semantics — a recording client would capture
 * the extractor's assumptions, not the engine's truth. The env is the same
 * DATABASE_URL the dal suite uses (precedent: dal test/dal.test.ts).
 *
 * Determinism is by construction, not by masking:
 *  - the fixture schema `fabric_spec_mig` is DROPped+recreated per group —
 *    every run starts from byte-identical initial state;
 *  - patch files are authored programmatically with fixed content — their
 *    sha256 is deterministic;
 *  - the ed25519 fixture keypair is generated per run but NEVER captured —
 *    it is scaffolding, not outcome (same pattern as the dal test suite);
 *  - registry projection excludes duration_ms/applied_at/updated_at/
 *    signed_key_id — engine stamps, never contract;
 *  - PG error texts are pinned to the documented env major version
 *    (golden-format §6.7 invariant).
 */
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { runMigrations, signManifest } from "../../primebrick-dal-v3/dist/migrations/index.js";
import { sha256Hex, normalizePatchEol } from "../../primebrick-dal-v3/dist/schema-diff/patch-naming.js";

// ── env: the same DATABASE_URL the dal suite uses ───────────────────────────
const envText = readFileSync("../primebrick-dal-v3/.env", "utf8");
const urlMatch = envText.match(/DATABASE_URL\s*=\s*(\S+)/);
if (!urlMatch) throw new Error("DATABASE_URL missing in primebrick-dal-v3/.env — extraction env undocumented");
const connectionString = urlMatch[1].trim().replace(/^["']|["']$/g, "");

const SCHEMA = "fabric_spec_mig";
const ACTOR = "fixture-actor";

// ── fixture crypto scaffolding — per-run, never captured (labeled fake) ─────
// FIXTURE-FAKE key material: generated in-memory per run, never persisted,
// never part of outcomes. Exists only to pass the manifest provenance gate.
const keypair = generateKeyPairSync("ed25519");
const FIXTURE_KEY = {
  pub: keypair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  priv: keypair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
};

const pool = new pg.Pool({ connectionString, max: 2 });

// ── fixture authoring ───────────────────────────────────────────────────────
interface Fixture {
  dir: string;
  patchesDir: string;
  writePatch: (name: string, sql: string, pragma?: string) => void;
  signAll: (names: string[]) => void;
}

function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "fabric-mig-"));
  const patchesDir = join(dir, "patches");
  mkdirSync(patchesDir, { recursive: true });
  return {
    dir,
    patchesDir,
    writePatch(name, sql, pragma = "") {
      writeFileSync(join(patchesDir, `${name}.sql`), `${pragma}${pragma ? "\n" : ""}${sql}`);
    },
    signAll(names) {
      const patches: Record<string, string> = {};
      for (const n of names) {
        const raw = readFileSync(join(patchesDir, `${n}.sql`), "utf8");
        patches[n] = sha256Hex(normalizePatchEol(raw));
      }
      const manifest = signManifest(
        { version: 1 as const, key_id: "fixture-release-key", issued_at: "2025-01-01T00:00:00.000Z", patches },
        FIXTURE_KEY.priv,
      );
      writeFileSync(join(dir, "MANIFEST.json"), JSON.stringify(manifest, null, 2));
      writeFileSync(
        join(dir, "keys.json"),
        JSON.stringify([{ key_id: "fixture-release-key", algo: "ed25519", public_key: FIXTURE_KEY.pub, trust: "release" }]),
      );
    },
  };
}

// ── schema reset — the deterministic initial state ─────────────────────────
async function resetSchema(): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
}

async function projectRegistry(): Promise<unknown[]> {
  const r = await pool.query(
    `SELECT patch_name, status, attempts, atomic, error
       FROM "${SCHEMA}".primebrick_database_patches ORDER BY patch_name`,
  ).catch(() => ({ rows: [] as never[] }));
  return r.rows.map((row) => ({
    patch_name: row.patch_name,
    status: row.status,
    attempts: row.attempts,
    atomic: row.atomic,
    ...(row.error ? { error: row.error } : {}),
  }));
}

// ── case runner — outcome capture, never stamps ─────────────────────────────
interface RunOptions {
  firstBoot?: boolean;
  approvedReviews?: string[];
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

// ── normalization registry (golden-format §6.7): the mkdtemp random suffix is
// volatile by construction — the fixture db-meta path is masked to the stable
// placeholder <dbmeta-dir> wherever an engine message embeds it. Same class as
// the M2.2 temp-table mask: volatility mask, never byte-mute.
function maskVolatile(text: string, fx: Fixture): string {
  return text.split(fx.dir).join('<dbmeta-dir>');
}

async function runCase(fx: Fixture, opts: RunOptions): Promise<Record<string, unknown>> {
  try {
    const res = await runMigrations({
      pool: pool as never,
      schema: SCHEMA,
      patchesDir: fx.patchesDir,
      actor: ACTOR,
      firstBoot: opts.firstBoot,
      approvedReviews: opts.approvedReviews,
    } as never);
    return {
      kind: "returned",
      result: projectResult(res as never),
      registry: await projectRegistry(),
    };
  } catch (err) {
    return {
      kind: "thrown",
      error: maskVolatile(err instanceof Error ? err.message : String(err), fx),
      registry: await projectRegistry(),
    };
  }
}

// ── deterministic fixture DDL — fully qualified, idempotent-free on purpose ─
const ddl = (table: string) =>
  `CREATE TABLE "${SCHEMA}".${table} (id int PRIMARY KEY, note text);`;

const cases: unknown[] = [];
const fixtures: Fixture[] = [];

async function group(fresh: boolean): Promise<Fixture> {
  if (fresh) await resetSchema();
  const fx = makeFixture();
  fixtures.push(fx);
  return fx;
}

async function main() {
  // ── group 1: fresh-boot → idempotent rerun → immutability ─────────────
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.writePatch("002_create_beta", ddl("beta"));
    fx.writePatch("003_create_gamma", ddl("gamma"));
    fx.signAll(["001_create_alpha", "002_create_beta", "003_create_gamma"]);

    cases.push({
      id: "apply/fresh-boot",
      input: { setup: "virgin schema, firstBoot: true", patches: ["001_create_alpha", "002_create_beta", "003_create_gamma"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
    cases.push({
      id: "apply/idempotent-rerun",
      input: { setup: "same state as previous case — no reset", patches: "unchanged", options: {} },
      outcome: await runCase(fx, {}),
    });
    // tamper: rewrite patch 001 with extra content and RE-SIGN honestly —
    // the provenance gate passes, the immutability guard is what must fire
    fx.writePatch("001_create_alpha", `${ddl("alpha")}\n-- tampered after registration\n`);
    fx.signAll(["001_create_alpha", "002_create_beta", "003_create_gamma"]);
    cases.push({
      id: "tamper/immutable-registered-patch",
      input: { setup: "patch 001 file altered after registration, manifest re-signed to match", patches: "001 altered", options: {} },
      outcome: await runCase(fx, {}),
    });
  }

  // ── group 2: review gate pending → approved resume ────────────────────
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.writePatch("002_reviewed_change", ddl("reviewed"), "-- pb:requires-review");
    fx.signAll(["001_create_alpha", "002_reviewed_change"]);

    cases.push({
      id: "gate/requires-review-pending",
      input: { setup: "virgin schema, firstBoot: true", patches: ["001_create_alpha", "002_reviewed_change (requires-review)"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
    cases.push({
      id: "gate/requires-review-approved",
      input: { setup: "same state — resume with admin approval", patches: "unchanged", options: { approvedReviews: ["002_reviewed_change"] } },
      outcome: await runCase(fx, { approvedReviews: ["002_reviewed_change"] }),
    });
  }

  // ── group 3: atomic failure stops ordering ────────────────────────────
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.writePatch("002_broken_sql", "THIS IS NOT VALID SQL;");
    fx.writePatch("003_create_gamma", ddl("gamma"));
    fx.signAll(["001_create_alpha", "002_broken_sql", "003_create_gamma"]);

    cases.push({
      id: "failure/atomic-rollback",
      input: { setup: "virgin schema, firstBoot: true", patches: ["001_create_alpha", "002_broken_sql (invalid)", "003_create_gamma"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
  }

  // ── group 4: first-boot guards ────────────────────────────────────────
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.signAll(["001_create_alpha"]);

    cases.push({
      id: "guard/first-boot-refusal",
      input: { setup: "virgin schema, NO firstBoot opt-in", patches: ["001_create_alpha"], options: {} },
      outcome: await runCase(fx, {}),
    });
  }
  {
    // bootstrap an EMPTY registry (firstBoot + zero patches), then run
    // without opt-in → incomplete-materialization refusal
    const fx0 = await group(true);
    await runCase(fx0, { firstBoot: true }); // bootstrap run — outcome not part of corpus
    const fx = makeFixture();
    fixtures.push(fx);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.signAll(["001_create_alpha"]);
    cases.push({
      id: "guard/empty-registry-incomplete",
      input: { setup: "registry table exists but is empty (bootstrap-only prior run), no firstBoot", patches: ["001_create_alpha"], options: {} },
      outcome: await runCase(fx, {}),
    });
  }

  // ── group 5: manifest provenance fail-closed ──────────────────────────
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.signAll(["001_create_alpha"]);
    // modify the file AFTER signing — content sha ≠ manifest
    writeFileSync(join(fx.patchesDir, "001_create_alpha.sql"), `${ddl("alpha")}\n-- unsigned mutation\n`);
    cases.push({
      id: "tamper/manifest-sha-mismatch",
      input: { setup: "virgin schema, firstBoot: true — patch file mutated after manifest signing", patches: ["001_create_alpha (mutated)"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
  }
  {
    const fx = await group(true);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    // no signAll — MANIFEST.json absent entirely
    cases.push({
      id: "tamper/manifest-missing",
      input: { setup: "virgin schema, firstBoot: true — no MANIFEST.json", patches: ["001_create_alpha"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
  }

  // ── group 6: check mode — pending never applied ───────────────────────
  {
    const fx = await group(true);
    // config_entries drives the mode — seed it before the run
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
    await pool.query(`CREATE TABLE "${SCHEMA}".config_entries (key text PRIMARY KEY, value text NOT NULL)`);
    await pool.query(`INSERT INTO "${SCHEMA}".config_entries (key, value) VALUES ('db_migration.mode', 'check')`);
    fx.writePatch("001_create_alpha", ddl("alpha"));
    fx.signAll(["001_create_alpha"]);
    cases.push({
      id: "check/pending-not-applied",
      input: { setup: "virgin schema + config_entries db_migration.mode=check, firstBoot: true", patches: ["001_create_alpha"], options: { firstBoot: true } },
      outcome: await runCase(fx, { firstBoot: true }),
    });
  }

  // ── emit golden ───────────────────────────────────────────────────────
  await resetSchema(); // leave no residue in the shared dev database
  for (const fx of fixtures) rmSync(fx.dir, { recursive: true, force: true });
  await pool.end();

  mkdirSync("golden/migrations", { recursive: true });
  const golden = {
    surface: "migration-outcomes",
    version: 1,
    generated_by: "extract-migrations.ts — real runMigrations on dev-machine live PG, fixture schema fabric_spec_mig reset per group; outcomes projected without stamps",
    invariants: [
      "extraction env is the documented dev-machine PG (same DATABASE_URL as the dal suite) — the surface is behavioral-on-real-DB by definition",
      "PG error texts are pinned to the env major version (PG 18.x at capture time)",
      "registry projection excludes duration_ms/applied_at/updated_at/signed_key_id — engine stamps, never contract",
      "fixture key material is per-run scaffolding, never captured, labeled fake",
      "thrown outcomes carry the exact engine error message — securityEvents never escape a throw by engine design",
    ],
    cases,
  };
  writeFileSync("golden/migrations/vectors.json", JSON.stringify(golden, null, 2) + "\n");
  console.log(`migrations extracted: cases=${cases.length}`);
  for (const c of cases as { id: string; outcome: { kind: string } }[]) {
    console.log(`  ${c.id} → ${c.outcome.kind}`);
  }
}

main().catch(async (err) => {
  console.error("extract-migrations failed:", err instanceof Error ? err.message : err);
  await pool.end().catch(() => {});
  process.exit(1);
});
