/**
 * read-fixture — the ONE shared scenario-execution path for read-path
 * behavioral outcomes. Used by BOTH the golden extractor
 * (tools/extract-read-path.ts) and the TS reference testee
 * (harness/testees/ts/read-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * Scenario shape (input is complete per case):
 *   { arrange: { sql: string[] },   // verbatim state setup (seed rows)
 *     op: { kind, ...args }         // the ONE measured read
 *   }
 * The query DSL is NEVER serialized as TS objects — filters/sorting travel
 * as plain descriptors ({field, op, value, operand?} / {field, dir}) that
 * every testee materializes into its native DSL. Values use the tagged
 * descriptor format for non-JSON types ({k:"bigint",v:"…"}).
 *
 * Reads never mutate — the outcome is the returned value or the thrown
 * error, projected through describeValue and volatile-masked by the same
 * positional rule as write-path (maskWriteVolatileDeep is reused as-is).
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  AuditableField,
  DeletableField,
  AuditableFieldType,
  DeletableFieldType,
  Filter,
  Sort,
  field,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { Repository, REPO_INTERNAL } from "../../primebrick-dal-v3/dist/repository/repository.js";
// Decimal imported through the SAME resolution path the dal runtime uses —
// instanceof identity is contractual: a different copy of the class would
// make the hydration descriptor invisible to the projector.
import { Decimal } from "../../primebrick-dal-v3/node_modules/@primebrick/core/dist/decimal.js";
import { readFileSync } from "node:fs";

export const READ_SCHEMA = "fabric_spec_read";
export const READ_ACTOR = "fixture-actor";

// ── fixture entity — canonical shape PLUS typed columns for the hydration
// contract: numeric (decimal revive), boolean, jsonb (pass-through), date
// (ISO string, NOT a Date — contractual pin). Audit trail is off: reads
// never write audit rows. ─────────────────────────────────────────────────
@Entity("read_items")
export class ReadItemEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  name!: string;

  @Column({ pgType: "text", nullable: true })
  description?: string;

  @Column({ pgType: "numeric", nullable: true })
  price?: Decimal;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  active!: boolean;

  @Column({ pgType: "jsonb", nullable: true })
  attrs?: Record<string, unknown>;

  @Column({ pgType: "date", nullable: true })
  day?: string;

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

// ── serializable DSL descriptors — the cross-language query input contract ─
export interface FilterDesc {
  field: string;
  op: string;
  value: unknown;
  operand?: "AND" | "OR";
}
export interface SortDesc {
  field: string;
  dir: "ASC" | "DESC";
}
export interface ReadOp {
  kind: "find-by-uuid" | "find-by-id" | "find" | "find-all" | "find-by-page" | "exists";
  uuid?: string;
  id?: unknown;
  throwIfNotFound?: boolean;
  deletedRecords?: "EXCLUDED" | "INCLUDED" | "ONLY";
  filters?: FilterDesc[];
  sorting?: SortDesc[];
  page?: number;
  recordsPerPage?: number;
}
export interface ReadScenario {
  arrange?: { sql: string[] };
  op: ReadOp;
}

// ── env: same DATABASE_URL doctrine as write-path/migrations ─────────────
export function readConnectionString(): string {
  const envText = readFileSync("../primebrick-dal-v3/.env", "utf8");
  const m = envText.match(/DATABASE_URL\s*=\s*(\S+)/);
  if (!m) throw new Error("DATABASE_URL missing in primebrick-dal-v3/.env — fixture env undocumented");
  return m[1]!.trim().replace(/^["']|["']$/g, "");
}

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: readConnectionString(), max: 2 });
}

export async function resetReadSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${READ_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${READ_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${READ_SCHEMA}".read_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      description text,
      price       numeric(12,2),
      active      boolean NOT NULL DEFAULT true,
      attrs       jsonb,
      day         date,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      deleted_at  timestamptz,
      deleted_by  text
    );
    CREATE UNIQUE INDEX read_items_uuid_idx ON "${READ_SCHEMA}".read_items (uuid);
  `);
}

// ── tagged descriptor serialization — decimal joins bigint/instant: type
// fidelity is the contract, never string coincidence. ─────────────────────
export function describeValue(x: unknown): unknown {
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (x instanceof Date) return { k: "instant", v: x.toISOString() };
  if (x instanceof Decimal) return { k: "decimal", v: x.toJSON() };
  if (x === null || x === undefined) return null;
  if (Array.isArray(x)) return x.map(describeValue);
  if (typeof x === "object") {
    const o: Record<string, unknown> = {};
    for (const key of Object.keys(x as object)) o[key] = describeValue((x as never)[key]);
    return o;
  }
  return x;
}

/** materialize a tagged descriptor back into a live value — the inverse of
 *  describeValue, used for filter operands traveling inside scenario input. */
export function materializeValue(x: unknown): unknown {
  if (x && typeof x === "object" && !Array.isArray(x)) {
    const d = x as { k?: string; v?: unknown };
    if (d.k === "bigint" && typeof d.v === "string") return BigInt(d.v);
    if (d.k === "decimal" && typeof d.v === "string") return d.v.replace(/d$/, "");
    const o: Record<string, unknown> = {};
    for (const key of Object.keys(x as object)) o[key] = materializeValue((x as never)[key]);
    return o;
  }
  if (Array.isArray(x)) return x.map(materializeValue);
  return x;
}

function projectValue(row: unknown): unknown {
  if (row == null) return null;
  if (Array.isArray(row)) return row.map(projectValue);
  if (typeof row === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
    return o;
  }
  return describeValue(row);
}

/** Translate the serializable DSL descriptors into the reference TS DSL —
 *  the exact mapping a native port reimplements in its own construction
 *  API. Never invent semantics here: one descriptor field ↔ one DSL node. */
function buildReadArgs(op: ReadOp): { fields: null; options: Record<string, unknown> } {
  const options: Record<string, unknown> = {};
  if (op.deletedRecords) options.deletedRecords = op.deletedRecords;
  if (op.throwIfNotFound !== undefined) options.throwIfNotFound = op.throwIfNotFound;
  if (op.filters?.length) {
    options.filters = op.filters.map((f) =>
      Filter.fieldValue(field(ReadItemEntity, f.field as never), f.op as never, materializeValue(f.value), f.operand ?? "AND"),
    );
  }
  if (op.sorting?.length) {
    options.sorting = op.sorting.map((s) => Sort.by(field(ReadItemEntity, s.field as never), s.dir));
  }
  return { fields: null, options };
}

/** Execute one complete scenario against the real Repository on live PG.
 *  Returns the RAW captured outcome (unmasked — masking is the shared
 *  post-processing step applied by extractor AND runner). */
export async function executeReadScenario(pool: pg.Pool, scenario: ReadScenario): Promise<Record<string, unknown>> {
  await resetReadSchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", READ_SCHEMA));
  }
  const dal = new Dal({
    connectionString: readConnectionString(),
    schemas: [READ_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-read",
  });
  const op = scenario.op;
  try {
    let result: unknown;
    const { fields, options } = buildReadArgs(op);
    if (op.kind === "find-by-uuid") {
      result = await dal.findByUUID(ReadItemEntity, op.uuid!, options as never);
    } else if (op.kind === "find-by-id") {
      result = await dal.findById(ReadItemEntity, materializeValue(op.id) as never, options as never);
    } else if (op.kind === "find") {
      result = await dal.find(ReadItemEntity, fields, options as never);
    } else if (op.kind === "find-all") {
      result = await dal.findAll(ReadItemEntity, fields, options as never);
    } else if (op.kind === "find-by-page") {
      result = await dal.findByPage(ReadItemEntity, op.page!, op.recordsPerPage!, fields, options as never);
    } else if (op.kind === "exists") {
      // exists is NOT exposed on the Dal gateway — it is service-layer
      // vocabulary consumed through repo.exists (entity-service.ts:1233).
      // Measured at the same Repository the gateway delegates to; the
      // boolean result carries no type-parser dependency.
      const repo = new Repository(pool as never, REPO_INTERNAL);
      result = await repo.exists(ReadItemEntity, options as never);
    } else throw new Error(`unknown op kind ${op.kind}`);
    return { kind: "returned", result: projectValue(result) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${READ_SCHEMA}" CASCADE`);
  }
}
