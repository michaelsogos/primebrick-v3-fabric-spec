/**
 * fle-query-plane-fixture — the ONE shared scenario-execution path for the
 * FLE RAM query plane (piece 6): fixture entity with hot+cold secured
 * columns → Dal gateway → makeEntityService.list on live PG. Used by BOTH
 * the golden extractor (tools/extract-fle-query-plane.ts) and the TS
 * reference testee — same calibration doctrine as list-composition-fixture.
 *
 * What the surface measures: the query PLANE semantics, never the crypto
 * (fle-crypto/fle-mesh-crypto already census the envelope and the custody
 * chain). The arrangement therefore freezes ciphertext as INPUT DATA:
 * plaintexts are sealed at extraction time by the deterministic fixture
 * sealer below (content-derived IV — same input, same bytes, so golden
 * regeneration is byte-stable and the extraction-diff gate stays honest),
 * and the frozen SQL replays verbatim in every testee. The custody port is
 * a FIXED-DEK fake at both ends: opening the frozen ciphertext re-emerges
 * the original plaintext by construction. Per-record key separation is not
 * fixture-relevant (it is censused in fle-mesh-crypto); subject binding in
 * the envelope AAD stays fully operative.
 *
 * Scenario shape mirrors list-composition:
 *   { arrange: { sql: string[] }, op: { kind: "list", query: ListQueryDesc } }
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import { createCipheriv, createHash } from "node:crypto";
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
import { extJsonStringify } from "../../primebrick-v3-core/src/ext-json.ts";
import { buildFieldCiphertext } from "../../primebrick-v3-core/src/field-ciphertext.ts";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { withColumnConstraints } from "../../primebrick-dal-v3/dist/meta/column-constraints.js";
import type { EntityMeta } from "../../primebrick-v3-core/src/entity-meta.ts";
import {
  readConnectionString,
  makePool as makeReadPool,
  describeValue,
} from "./read-fixture.ts";
import type { ListQueryDesc } from "./list-composition-fixture.ts";

export const FLE_QP_SCHEMA = "fabric_spec_fle_qp";
export const FLE_QP_ACTOR = "fixture-actor";

// ── fixture entity — canonical audit+deletable skeleton, three secured
// columns across the query-power spectrum: hot text (the search/filter/sort
// surface), hot numeric int4 (typed-scalar comparisons + ordering), cold
// text (the refusal surface). anonymized_at is auto-derived in meta by the
// secured presence (piece 7.5) — the base DDL carries it physically. ──
@Entity("fle_query_items")
export class FleQueryItemEntity {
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
  @FieldSecured({ hot: true })
  @Column({ pgType: "int4", nullable: true })
  secret_number?: number;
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

// ── authored meta fragment — what a brick author writes: domain columns
// only. cold_note is declared (displayable, never queryable — the merge
// forces its flags off); the hot columns keep their derived query power
// (text: all three; int4: filterable/sortable, never searchable). ──
export const FLE_QP_META: EntityMeta = {
  entity: "fle_query_item",
  translation_key: "fle_query_item",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "name",
  columns: [
    { key: "name", label_key: "fixture.entities.fle_query_item.fields.name", type: "text", order: 10 },
    { key: "active", label_key: "fixture.entities.fle_query_item.fields.active", type: "boolean", order: 20 },
    { key: "secret_text", label_key: "fixture.entities.fle_query_item.fields.secret_text", type: "text", order: 30 },
    { key: "secret_number", label_key: "fixture.entities.fle_query_item.fields.secret_number", type: "number", order: 40 },
    { key: "cold_note", label_key: "fixture.entities.fle_query_item.fields.cold_note", type: "text", order: 50 },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
} as EntityMeta;

/** The COMPOSED meta — production-faithful (config-entries.meta.ts precedent):
 *  bricks compose withColumnConstraints at module scope and the service
 *  receives the composed shape, where cold secured columns carry their
 *  enforced-off query flags (out of the search scope and the filter/sort
 *  allowlists by derivation) and hot columns keep their query power. */
export const FLE_QP_COMPOSED_META = withColumnConstraints(FLE_QP_META as never, FleQueryItemEntity as never) as EntityMeta;

// ── the fixture DEK + deterministic sealer ───────────────────────────────
// Fixed 32-byte test key — fixture-scoped, never a secret (the schema is
// scratch, the data is fixture plaintext). The sealer reproduces the frozen
// envelope grammar byte-exactly with a CONTENT-DERIVED iv: sha256 over the
// namespace|subject|field|plaintext chain, first 12 bytes. Deterministic
// across extraction runs — the golden's frozen arrangement SQL is stable,
// which the extraction-diff currency gate requires. Random-iv production
// sealing is the reference behavior and stays untouched in dal; this is
// fixture INPUT construction, never implementation-under-test.
export const FLE_QP_DEK: Uint8Array = createHash("sha256").update("fle-query-plane-fixture-dek").digest();

export function fixtureSeal(subject: string, field: string, plaintext: string): string {
  const iv = createHash("sha256")
    .update(`fle-query-plane-fixture|${subject}|${field}|${plaintext}`)
    .digest()
    .subarray(0, 12);
  const cipher = createCipheriv("aes-256-gcm", FLE_QP_DEK, iv);
  cipher.setAAD(Buffer.from(subject, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, ct, tag]).toString("base64url");
  return buildFieldCiphertext(subject, payload);
}

/** Seal one secured value exactly as the write path would serialize it:
 *  strings raw, numbers/booleans ext-json typed (field-write-path.ts:116-119). */
export function sealSecuredInput(subject: string, field: string, value: unknown): string {
  const serialized = typeof value === "string" ? value : extJsonStringify(value);
  return fixtureSeal(subject, field, serialized);
}

/** The fixed-DEK custody fake — same shape as FieldKeyCustodyPort, zero
 *  storage interaction: resolution is pure deterministic return. The python
 *  testee carries the byte-identical mirror. */
export function fixtureCustody() {
  return {
    async resolveDek(_input: { schema: string; subject: string; execute: unknown }): Promise<Uint8Array> {
      return FLE_QP_DEK;
    },
  };
}

export { readConnectionString };
export function makePool(): pg.Pool {
  return makeReadPool();
}

export async function resetFleQpSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${FLE_QP_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${FLE_QP_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${FLE_QP_SCHEMA}".fle_query_items (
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
    CREATE UNIQUE INDEX fle_query_items_uuid_idx ON "${FLE_QP_SCHEMA}".fle_query_items (uuid);
    CREATE TABLE "${FLE_QP_SCHEMA}".fle_query_items_pii (
      entity_uuid   uuid NOT NULL PRIMARY KEY,
      secret_text   text,
      secret_number text,
      cold_note     text
    );
  `);
}

export interface FleQpScenario {
  arrange?: { sql: string[] };
  op: { kind: "list"; query: ListQueryDesc };
}

export async function executeFleQpScenario(pool: pg.Pool, scenario: FleQpScenario): Promise<Record<string, unknown>> {
  await resetFleQpSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", FLE_QP_SCHEMA));
  }
  const dal = new Dal({
    connectionString: readConnectionString(),
    schemas: [FLE_QP_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-fle-qp",
    fieldKeyCustody: fixtureCustody() as never,
  });
  try {
    // The gateway path — exactly how bricks obtain their service: the Dal
    // injects its own Repository carrying the custody port, so both the
    // read-path decrypt edge and the RAM index warm resolve keys through
    // the one injected custody.
    const service = dal.entityService({
      entity: FleQueryItemEntity as never,
      actor: () => FLE_QP_ACTOR,
      list: { meta: FLE_QP_COMPOSED_META },
    } as never);
    const result = await service.list(scenario.op.query as never);
    // RAW outcome — never masked here: positional volatile masking is
    // runner-side (and extractor-side for golden capture) per the testee
    // protocol; a testee that masks is a masking-drift channel.
    return { kind: "returned", result: describeValue(result) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${FLE_QP_SCHEMA}" CASCADE`);
  }
}
