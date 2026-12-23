/**
 * fle-erasure-fixture — the ONE shared scenario-execution path for the FLE
 * erasure plane (piece 9 — crypto-shredding): fixture entity with secured
 * columns → REAL write path (true MeshDekCustody on the documented mesh
 * double) → REAL obliviateRows primitive → REAL read/write paths after the
 * oblio. Used by BOTH the golden extractor (tools/extract-fle-erasure.ts)
 * and the TS reference testee — same calibration doctrine as write-fixture.
 *
 * What the surface measures: the erasure CIRCLE semantics — key destruction
 * + anonymized_at stamping + post-erasure read absorption + post-erasure
 * write refusal. Never the crypto envelope (fle-crypto/fle-mesh-crypto
 * already census it): the custody here is the TRUE MeshDekCustody of the
 * sdk, provisioned over the documented in-memory mesh double ("in-memory
 * doubles in tests — the provider never knows HOW the mesh store is
 * backed", internal-kms-provider.ts) with a fixed fixture root, so the
 * crypto_keys destroy-check being measured is the production one, never a
 * fixture reimplementation.
 *
 * Scenario shape — the erasure circle is intrinsically sequential (the
 * pre-state of a post-erasure read can only be produced BY the oblio, and
 * the secured pre-state can only be produced by the real write path — SQL
 * arrangement cannot mint custody), so the scenario is a step sequence
 * whose EVERY step outcome is frozen in execution order (evolution of the
 * one-op doctrine, ledgered in the lane plan: arrange-SQL stays for the
 * rare non-secured pre-state, the measured sequence is the contract):
 *   { arrange?: { sql: string[] },
 *     steps: [ { kind, payload?, uuid_from?, save_as?, actor? } ] }
 * Step kinds: add | update | delete | get | obliviate | inspect.
 * Outcome: { steps: [...outcomes in order], tables } — tables is the final
 * semantic projection (base + pii + crypto_keys), ciphertext/strings masked
 * positionally (`<cipher-N>`), uuids/timestamps by the shared rule.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import type pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  AuditableField,
  DeletableField,
  AuditableFieldType,
  DeletableFieldType,
  FieldSecured,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { Repository, REPO_INTERNAL } from "../../primebrick-dal-v3/dist/repository/repository.js";
import { withColumnConstraints } from "../../primebrick-dal-v3/dist/meta/column-constraints.js";
import type { EntityMeta } from "../../primebrick-v3-core/src/entity-meta.ts";
import { MeshDekCustody } from "../../primebrick-v3-sdk/src/kms/dek-custody.ts";
import {
  writeConnectionString,
  makePool as makeWritePool,
  describeValue,
  maskWriteVolatileDeep,
} from "./write-fixture.ts";

export const FLE_ERA_SCHEMA = "fabric_spec_fle_era";
export const FLE_ERA_ACTOR = "fixture-actor";

// ── fixture entity — canonical audit+deletable skeleton with two secured
// columns across the query-power spectrum: one hot (secret_text), one cold
// (cold_note). The destruction is indiscriminate by construction — both
// die with the one per-record key; having both in the fixture makes the
// indiscriminate-ness measurable. anonymized_at is auto-derived in meta by
// the secured presence — the base DDL carries it physically. ──
@Entity("fle_erasure_items")
export class FleErasureItemEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 255, nullable: false })
  name!: string;
  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  active!: boolean;
  @FieldSecured({ hot: true })
  @Column({ pgType: "text", nullable: true })
  secret_text?: string;
  @FieldSecured()
  @Column({ pgType: "text", nullable: true })
  cold_note?: string;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

// ── authored meta fragment + composition — production-faithful (the service
// constructor requires the composed list meta even when the scenario never
// lists): hot secret_text keeps its query power, cold_note is enforced off
// by the merge. ──
export const FLE_ERA_META: EntityMeta = {
  entity: "fle_erasure_item",
  translation_key: "fle_erasure_item",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "fixture.entities.fle_erasure_item.fields.name", type: "text", order: 10 },
    { key: "active", label_key: "fixture.entities.fle_erasure_item.fields.active", type: "boolean", order: 20 },
    { key: "secret_text", label_key: "fixture.entities.fle_erasure_item.fields.secret_text", type: "text", order: 30 },
    { key: "cold_note", label_key: "fixture.entities.fle_erasure_item.fields.cold_note", type: "text", order: 40 },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
} as EntityMeta;

export const FLE_ERA_COMPOSED_META = withColumnConstraints(FLE_ERA_META as never, FleErasureItemEntity as never) as EntityMeta;

// ── the documented mesh double (internal-kms-provider.ts contract): fixed
// fixture root material at generation 1, anchor sealed — the true custody
// chain runs over it, so crypto_keys rows are real mints and the destroy
// check is the production one. Never a secret: fixture data, scratch schema. ─
const FIXTURE_ROOT = new Uint8Array(32).fill(7);
export function fixtureMeshStore() {
  return {
    currentGeneration(): number | null {
      return 1;
    },
    rootFor(generation: number): Uint8Array | null {
      return generation === 1 ? FIXTURE_ROOT : null;
    },
    anchorSealed(): boolean {
      return true;
    },
  };
}

export { writeConnectionString };
export function makePool(): pg.Pool {
  return makeWritePool();
}

export async function resetFleEraSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${FLE_ERA_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${FLE_ERA_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${FLE_ERA_SCHEMA}".fle_erasure_items (
      id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid          uuid NOT NULL DEFAULT uuidv7(),
      name          varchar(255) NOT NULL,
      active        boolean NOT NULL DEFAULT true,
      anonymized_at timestamptz,
      created_at    timestamptz NOT NULL DEFAULT now(),
      created_by    text NOT NULL DEFAULT '',
      updated_at    timestamptz NOT NULL DEFAULT now(),
      updated_by    text NOT NULL DEFAULT '',
      version       integer NOT NULL DEFAULT 1,
      deleted_at    timestamptz,
      deleted_by    text
    );
    CREATE UNIQUE INDEX fle_erasure_items_uuid_idx ON "${FLE_ERA_SCHEMA}".fle_erasure_items (uuid);
    CREATE TABLE "${FLE_ERA_SCHEMA}".fle_erasure_items_pii (
      entity_uuid   uuid NOT NULL PRIMARY KEY,
      secret_text   text,
      cold_note     text
    );
    CREATE TABLE "${FLE_ERA_SCHEMA}".crypto_keys (
      subject_id   text NOT NULL PRIMARY KEY,
      wrapped_dek  text,
      created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
      destroyed_at timestamptz
    );
  `);
}

export interface EraStep {
  kind: "add" | "update" | "delete" | "get" | "obliviate" | "inspect";
  save_as?: string;
  uuid_from?: string;
  payload?: Record<string, unknown>;
  actor?: string;
  /** obliviate-only: target refs — list of saved-row names; absent means
   *  the single uuid_from target. */
  targets?: string[];
}
export interface EraScenario {
  arrange?: { sql: string[] };
  steps: EraStep[];
}

/** ciphertext masking — ciphertext strings are volatile by construction
 *  (random production iv) and never the measured surface here: positional
 *  `<cipher-N>` tokens, same value → same token, so IDENTITY relations
 *  (same ciphertext carried in two places) survive the mask. */
const CIPHER_RE = /enc:v1:[0-9a-f-]{36}:s:[A-Za-z0-9_-]+/g;
export function maskEraVolatile(value: unknown): unknown {
  const ciphers = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      return v.replace(CIPHER_RE, (m) => {
        if (!ciphers.has(m)) ciphers.set(m, `<cipher-${ciphers.size + 1}>`);
        return ciphers.get(m)!;
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as object)) o[k] = walk(x);
      return o;
    }
    return v;
  };
  return maskWriteVolatileDeep(walk(value));
}

function errOutcome(err: unknown): Record<string, unknown> {
  const e = err as Error & { code?: string };
  return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
}

/** Semantic projection of the final state — the erasure contract lives in
 *  these facts: per base row the anonymized_at presence/absence (masked
 *  timestamp when present, so the RELATION of re-stamping stays visible),
 *  version, the business shell; per crypto_keys row the wrapped/destroyed
 *  state booleans plus the masked timestamps (repeat-oblio stability shows
 *  as token identity); per pii row the ciphertext-presence booleans — the
 *  ciphertext bytes themselves are crypto surface, never erasure surface. */
async function projectEraTables(pool: pg.Pool): Promise<unknown> {
  const base = await pool.query(
    `SELECT uuid, name, active, anonymized_at, version, deleted_at IS NOT NULL AS soft_deleted
     FROM "${FLE_ERA_SCHEMA}".fle_erasure_items ORDER BY id`,
  );
  // created_at of the key row is NOT projected — deliberately: it is minted
  // INSIDE the add step (intra-step timing), so whether it shares a
  // millisecond with the base insert's clock_timestamp is wall-clock luck no
  // cross-step pacing can ever fix, and the masked token positions would
  // flake run to run (measured: repeat-key-guard flaked py-side on exactly
  // this column). It is decorative evidence for THIS surface — the erasure
  // facts are wrapped_present and destroyed_at; the birth instant of the key
  // is crypto-custody surface, already censused in fle-mesh-crypto.
  const keys = await pool.query(
    `SELECT subject_id, wrapped_dek IS NOT NULL AS wrapped_present, destroyed_at
     FROM "${FLE_ERA_SCHEMA}".crypto_keys ORDER BY subject_id`,
  );
  const pii = await pool.query(
    `SELECT entity_uuid, secret_text IS NOT NULL AS secret_text_present, cold_note IS NOT NULL AS cold_note_present
     FROM "${FLE_ERA_SCHEMA}".fle_erasure_items_pii ORDER BY entity_uuid`,
  );
  return describeValue({
    base_rows: base.rows,
    crypto_keys: keys.rows,
    pii_rows: pii.rows,
  });
}

/** mid-sequence inspection — same semantic projection, emitted as a step
 *  outcome so stability RELATIONS across the sequence freeze in the golden
 *  (token identity/difference is the observable, never the raw value). */
async function inspectOutcome(pool: pg.Pool): Promise<Record<string, unknown>> {
  return { kind: "returned", result: await projectEraTables(pool) };
}

export async function executeFleEraScenario(pool: pg.Pool, scenario: EraScenario): Promise<Record<string, unknown>> {
  await resetFleEraSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", FLE_ERA_SCHEMA));
  }
  const custody = new MeshDekCustody(fixtureMeshStore() as never);
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [FLE_ERA_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-fle-era",
    fieldKeyCustody: custody as never,
  });
  const saved = new Map<string, Record<string, unknown>>();
  const stepOutcomes: unknown[] = [];
  try {
    const service = dal.entityService({
      entity: FleErasureItemEntity as never,
      actor: () => FLE_ERA_ACTOR,
      list: { meta: FLE_ERA_COMPOSED_META },
    } as never);
    let firstStep = true;
    for (const step of scenario.steps) {
      try {
        // deterministic step pacing — fixture scaffolding, never the machine
        // under test: without it, whether two consecutive steps share a
        // millisecond is wall-clock luck, so the COUNT of distinct masked
        // timestamp tokens varies run to run and the frozen golden cannot
        // hold stably across languages (measured: no-key-noop flaked py-side
        // on ts-1/ts-2 positions after the in-transaction repair). 5ms of
        // separation makes cross-step token identity deterministic by
        // construction; intra-step timestamps keep the natural driver
        // latency profile every DB-stateful surface already lives with.
        if (!firstStep) await pool.query("SELECT pg_sleep(0.005)");
        firstStep = false;
        if (step.kind === "add") {
          const row = (await (service as never as { create: (b: unknown) => Promise<unknown> }).create(step.payload ?? {})) as Record<string, unknown>;
          if (step.save_as) saved.set(step.save_as, row);
          stepOutcomes.push({ kind: "returned", result: describeValue(row) });
        } else if (step.kind === "get") {
          const uuid = String(saved.get(step.uuid_from ?? "")?.uuid ?? step.uuid_from ?? "");
          const row = (await service.get(uuid as never)) as Record<string, unknown>;
          if (step.save_as) saved.set(step.save_as, row);
          stepOutcomes.push({ kind: "returned", result: describeValue(row) });
        } else if (step.kind === "update") {
          const ref = saved.get(step.uuid_from ?? "");
          const uuid = String(ref?.uuid ?? step.uuid_from ?? "");
          const payload = { ...(step.payload ?? {}) } as Record<string, unknown>;
          if (payload.version === "$ref" && ref) payload.version = ref.version;
          const row = (await (service as never as { update: (u: string, b: unknown) => Promise<unknown> }).update(uuid, payload)) as Record<string, unknown>;
          if (step.save_as) saved.set(step.save_as, row);
          stepOutcomes.push({ kind: "returned", result: describeValue(row) });
        } else if (step.kind === "delete") {
          const ref = saved.get(step.uuid_from ?? "");
          const uuid = String(ref?.uuid ?? step.uuid_from ?? "");
          const row = (await service.delete(uuid as never, ref?.version as never)) as Record<string, unknown>;
          if (step.save_as) saved.set(step.save_as, row);
          stepOutcomes.push({ kind: "returned", result: describeValue(row) });
        } else if (step.kind === "obliviate") {
          const refs = step.targets ?? [step.uuid_from ?? ""];
          const targets = refs.map((r) => ({
            entityClass: FleErasureItemEntity as never,
            uuid: String(saved.get(r)?.uuid ?? r),
          }));
          // the primitive inside ONE caller-owned transaction — the
          // production shape (the domain op never runs the oblio in
          // autocommit: destruction+stamping commit atomically). The tx
          // boundary ALSO makes the stamp semantics deterministic by
          // construction: now() is transaction-time, so every stamp of one
          // oblio — multi-target included — carries the SAME timestamp in
          // every execution of every language; the autocommit variant made
          // the distinct-timestamp COUNT timing-dependent per millisecond,
          // which the masked golden cannot freeze stably (measured: the
          // multi-target case flaked py-side on token positions). The
          // events emission stays gated-off without an events port in BOTH
          // languages, so the frozen contract is the SQL effect.
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            const repo = new Repository(client as never, REPO_INTERNAL, undefined, custody as never);
            await repo.obliviateRows(targets, { actor: step.actor ?? FLE_ERA_ACTOR });
            await client.query("COMMIT");
          } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
          } finally {
            client.release();
          }
          stepOutcomes.push({ kind: "returned", result: null });
        } else if (step.kind === "inspect") {
          stepOutcomes.push(await inspectOutcome(pool));
        }
      } catch (err) {
        stepOutcomes.push(errOutcome(err));
      }
    }
    return { steps: stepOutcomes, tables: await projectEraTables(pool) };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${FLE_ERA_SCHEMA}" CASCADE`);
  }
}
