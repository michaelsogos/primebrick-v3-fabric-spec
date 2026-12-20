/**
 * sequence-fixture — the ONE shared scenario-execution path for the
 * sequence-runtime behavioral surface. Used by BOTH the golden extractor
 * (tools/extract-sequence-runtime.ts) and the TS reference testee
 * (harness/testees/ts/sequence-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * The measured unit is the REAL Dal gateway write path on live PG with the
 * production-shape builtin tables (sequences / sequence_counters — patch
 * 20261124144443 shape):
 *  - omission on create allocates the column's default sequence
 *    (`<table>.<field>` catalog row auto-materialized at first use);
 *  - the counter claim and the entity write share ONE transaction — a
 *    failing write rolls the counter back;
 *  - raw literals are rejected even when the API-layer predicate is
 *    bypassed (repository-strict);
 *  - sequence directives allocate explicitly: `{seq:uuid}` shares the
 *    series, `{seq:{pattern,step,start,at}}` materializes an expression
 *    sequence — the `at` key makes date-token rendering deterministic.
 *
 * Scenario shape — sequences are inherently multi-write behavior, so the
 * scenario carries an ops ARRAY executed in order; the first throw ends
 * the scenario (the outcome IS the throw):
 *   { arrange?: { sql: string[] }, ops: [{ kind: "add"|"update", payload }],
 *   }
 * Outcome projection: { kind: <last op kind>, ops: [{kind, result|error}],
 * tables } — entity rows + catalog + counter rows, bigints tagged,
 * volatiles masked by the shared maskWriteVolatileDeep.
 *
 * Wire note: JSON cannot carry bigints — directive step/start travel as
 * decimal strings and are revived to bigint at execution (fixture-owned
 * wire representation, identical in every port).
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  SequenceField,
  AuditableField,
  AuditableFieldType,
  sequenceBoundUuid,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import {
  writeConnectionString,
  describeValue,
  maskWriteVolatileDeep,
} from "./write-fixture.ts";

export const SEQ_SCHEMA = "fabric_spec_seq";
export const SEQ_ACTOR = "fixture-actor";

@Entity("seq_orders")
export class SeqOrderEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255, nullable: false })
  note!: string;

  @Column({ pgType: "varchar", length: 255, nullable: false })
  required_col!: string;

  @SequenceField({ pattern: "ORD-{seq:5}", step: 1n, start: 1n, tz: "UTC" })
  @Column({ pgType: "varchar", length: 50, nullable: true })
  numero?: string;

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
}

/** The deterministic catalog uuid of the column's default binding —
 *  directives can name it without a lookup roundtrip. */
export const SEQ_NUMERO_UUID = sequenceBoundUuid("seq_orders.numero");

const auditCols = `created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL, version int4 DEFAULT 1 NOT NULL`;

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: writeConnectionString(), max: 2 });
}

export async function resetSequenceSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${SEQ_SCHEMA}" CASCADE; CREATE SCHEMA "${SEQ_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${SEQ_SCHEMA}".sequences (
      ${auditCols}, deleted_at timestamptz, deleted_by text,
      uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
      name varchar(100) NOT NULL, pattern text NOT NULL,
      step int8 DEFAULT 1 NOT NULL, start int8 DEFAULT 1 NOT NULL,
      tz varchar(100) DEFAULT 'UTC' NOT NULL,
      description_key varchar(200), sez varchar(200), sez2 varchar(200), sez3 varchar(200),
      binding_key varchar(130), revive_every varchar(30), revive_grace varchar(30), revive_slot varchar(10),
      expire_at timestamptz, switch_at timestamptz, default_from timestamptz,
      revived_from uuid, revived_at timestamptz, revived_by varchar(100)
    );
    CREATE TABLE "${SEQ_SCHEMA}".sequences_audit (
      uuid uuid NOT NULL DEFAULT uuidv7(), entity_uuid uuid NOT NULL, action text NOT NULL,
      changed_at timestamptz NOT NULL, changed_by text NOT NULL DEFAULT 'system',
      version integer NOT NULL, delta jsonb NOT NULL, PRIMARY KEY (uuid, changed_at)
    );
    CREATE TABLE "${SEQ_SCHEMA}".sequence_counters (
      ${auditCols},
      uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
      sequence_uuid uuid NOT NULL, period_key varchar(64) DEFAULT '' NOT NULL,
      partition_key varchar(255) DEFAULT '' NOT NULL, counter int8 NOT NULL,
      last_alloc_at timestamptz, last_alloc_by varchar(100), last_alloc_count int8
    );
    CREATE UNIQUE INDEX sequence_counters_identity ON "${SEQ_SCHEMA}".sequence_counters (sequence_uuid, period_key, partition_key);
    CREATE TABLE "${SEQ_SCHEMA}".seq_orders (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL DEFAULT uuidv7(),
      note varchar(255) NOT NULL,
      required_col varchar(255) NOT NULL,
      numero varchar(50),
      ${auditCols}
    );
    CREATE UNIQUE INDEX seq_orders_uuid_idx ON "${SEQ_SCHEMA}".seq_orders (uuid);
  `);
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  if (Array.isArray(row)) return row.map(projectRow);
  if (typeof row !== "object") return describeValue(row);
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

async function projectTables(pool: pg.Pool): Promise<unknown> {
  const proj = (rows: Record<string, unknown>[]) =>
    rows.map((r) => {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(r)) o[k] = describeValue(r[k]);
      return o;
    });
  const orders = await pool.query(
    `SELECT id, uuid, note, required_col, numero, created_at, created_by, updated_at, updated_by, version
       FROM "${SEQ_SCHEMA}".seq_orders ORDER BY id`,
  );
  const sequences = await pool.query(
    `SELECT uuid, name, pattern, step, start, tz, binding_key, created_at, created_by, version
       FROM "${SEQ_SCHEMA}".sequences ORDER BY created_at, name`,
  );
  const counters = await pool.query(
    `SELECT sequence_uuid, period_key, partition_key, counter, last_alloc_count, version
       FROM "${SEQ_SCHEMA}".sequence_counters ORDER BY sequence_uuid, period_key, partition_key`,
  );
  return {
    seq_orders: proj(orders.rows),
    sequences: proj(sequences.rows),
    sequence_counters: proj(counters.rows),
  };
}

export interface SequenceScenario {
  arrange?: { sql: string[] };
  ops: {
    kind: "add" | "update";
    payload: Record<string, unknown>;
    matchBy?: string;
  }[];
}

/** Revive the wire representation of directives: step/start travel as
 *  decimal strings (JSON carries no bigint); the symbolic catalog uuid
 *  placeholder resolves to the deterministic binding uuid. */
function revivePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const revive = (node: unknown): unknown => {
    if (typeof node === "string") return node === "__SEQNUM_UUID__" ? SEQ_NUMERO_UUID : node;
    if (Array.isArray(node)) return node.map(revive);
    if (node && typeof node === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as object)) {
        if ((k === "step" || k === "start") && typeof v === "string" && /^-?\d+$/.test(v)) o[k] = BigInt(v);
        else o[k] = revive(v);
      }
      return o;
    }
    return node;
  };
  return revive(payload) as never;
}

/** Execute one scenario against the real Dal on live PG: arrange SQL first,
 *  then the ops in order — the first throw ends the scenario, its shape IS
 *  the outcome. */
export async function executeSequenceScenario(pool: pg.Pool, scenario: SequenceScenario): Promise<Record<string, unknown>> {
  await resetSequenceSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", SEQ_SCHEMA).replaceAll("__SEQNUM_UUID__", SEQ_NUMERO_UUID));
  }
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [SEQ_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-sequence",
  });
  const opsOut: Record<string, unknown>[] = [];
  try {
    for (const op of scenario.ops) {
      const payload = revivePayload(op.payload);
      try {
        let result: unknown;
        if (op.kind === "add") {
          result = await dal.add(SeqOrderEntity, payload as never, { actor: SEQ_ACTOR } as never);
        } else {
          const opts: Record<string, unknown> = { actor: SEQ_ACTOR };
          if (op.matchBy) opts.matchBy = op.matchBy;
          result = await dal.update(SeqOrderEntity, payload as never, opts as never);
        }
        opsOut.push({ kind: "returned", result: projectRow(result) });
      } catch (err) {
        const e = err as Error & { code?: string };
        opsOut.push({ kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null });
        break; // the throw ends the scenario — its shape IS the outcome
      }
    }
    const last = opsOut[opsOut.length - 1] ?? { kind: "returned" };
    return { kind: last.kind, ops: opsOut, tables: await projectTables(pool) };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${SEQ_SCHEMA}" CASCADE`);
  }
}

export { describeValue, maskWriteVolatileDeep };
