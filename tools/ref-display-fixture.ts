/**
 * ref-display-fixture — the ONE shared scenario-execution path for the
 * ref-display-joins behavioral surface. Used by BOTH the golden extractor
 * (tools/extract-ref-display-joins.ts) and the TS reference testee
 * (harness/testees/ts/ref-display-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * The measured unit is the REAL `dal.entityService` composition on live PG:
 *  - for every column carrying `@Ref("entity_name")` the composed read LEFT
 *    JOINs the target entity and projects `<col>_name` rendered from the
 *    target's display template (`"${ragione_sociale} (${codice})"` — tokens
 *    interpolate the target's columns, literals verbatim);
 *  - null ref → null name (LEFT JOIN null propagation);
 *  - orphan ref (uuid pointing nowhere) → the RAW uuid text as fallback,
 *    never a wrong name;
 *  - an UNREGISTERED target degrades honestly: no join, no `_name` key at
 *    all — the raw uuid column is all the wire carries;
 *  - composite template tokens NULL → empty segment; the whole expression
 *    is NULL only when EVERY token is NULL.
 *
 * Scenario shape mirrors write-modes:
 *   { arrange: { sql: string[] },   // verbatim state setup
 *     op: { kind: "svc-list" | "svc-get", uuid? } }
 * Outcome projection: { kind, result, tables } — rows ordered
 * deterministically, bigints as tagged descriptors, volatiles masked by the
 * SAME shared maskWriteVolatileDeep (imported from write-fixture — never
 * duplicated). All arranged rows use FIXED uuids, so the surface carries no
 * volatile identity content at all; the mask stays as the defensive net.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  Ref,
  AuditableField,
  AuditableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import {
  writeConnectionString,
  describeValue,
  maskWriteVolatileDeep,
} from "./write-fixture.ts";

export const RD_SCHEMA = "fabric_spec_rd";
export const RD_ACTOR = "fixture-actor";

// ── fixture entities — two display-joined targets (composite template and
//    single-token template) plus the referrer carrying three @Ref columns:
//    customer_uuid → registered composite target, carrier_uuid → registered
//    single-token target, ghost_uuid → a name NEVER registered (degradation
//    census). Fixed arrange uuids are version-6-shaped so they can never
//    collide with the uuidv7 volatile mask. ────────────────────────────────
@Entity("ref_customers")
export class RefCustomerEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  ragione_sociale!: string;

  @Column({ pgType: "varchar", length: 50, nullable: true })
  codice?: string;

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

@Entity("ref_carriers")
export class RefCarrierEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  label!: string;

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

@Entity("ref_orders")
export class RefOrderEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255 })
  note!: string;

  @Ref("ref_customer")
  @Column({ pgType: "uuid", nullable: true })
  customer_uuid?: UUID;

  @Ref("ref_carrier")
  @Column({ pgType: "uuid", nullable: true })
  carrier_uuid?: UUID;

  @Ref("ref_ghost")
  @Column({ pgType: "uuid", nullable: true })
  ghost_uuid?: UUID;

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

const auditCols = `created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '',
      version integer NOT NULL DEFAULT 1`;

export function makePool(): pg.Pool {
  return new pg.Pool({ connectionString: writeConnectionString(), max: 2 });
}

export async function resetRefDisplaySchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${RD_SCHEMA}" CASCADE; CREATE SCHEMA "${RD_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${RD_SCHEMA}".ref_customers (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL,
      ragione_sociale varchar(255) NOT NULL,
      codice varchar(50),
      ${auditCols}
    );
    CREATE UNIQUE INDEX ref_customers_uuid_idx ON "${RD_SCHEMA}".ref_customers (uuid);
    CREATE TABLE "${RD_SCHEMA}".ref_carriers (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL,
      label varchar(255) NOT NULL,
      ${auditCols}
    );
    CREATE UNIQUE INDEX ref_carriers_uuid_idx ON "${RD_SCHEMA}".ref_carriers (uuid);
    CREATE TABLE "${RD_SCHEMA}".ref_orders (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL,
      note varchar(255) NOT NULL,
      customer_uuid uuid,
      carrier_uuid uuid,
      ghost_uuid uuid,
      ${auditCols}
    );
    CREATE UNIQUE INDEX ref_orders_uuid_idx ON "${RD_SCHEMA}".ref_orders (uuid);
  `);
}

async function projectTables(pool: pg.Pool): Promise<unknown> {
  const proj = (rows: Record<string, unknown>[]) =>
    rows.map((r) => {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(r)) o[k] = describeValue(r[k]);
      return o;
    });
  const customers = await pool.query(`SELECT * FROM "${RD_SCHEMA}".ref_customers ORDER BY id`);
  const carriers = await pool.query(`SELECT * FROM "${RD_SCHEMA}".ref_carriers ORDER BY id`);
  const orders = await pool.query(`SELECT * FROM "${RD_SCHEMA}".ref_orders ORDER BY id`);
  return {
    ref_customers: proj(customers.rows),
    ref_carriers: proj(carriers.rows),
    ref_orders: proj(orders.rows),
  };
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  if (Array.isArray(row)) return row.map(projectRow);
  if (typeof row !== "object") return describeValue(row);
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

const ORDER_META = {
  entity: "ref_order",
  translation_key: "ref_order",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "note",
  columns: [
    { key: "note", label_key: "fixture.entities.ref_order.fields.note", type: "text", order: 10 },
    { key: "customer_uuid", label_key: "fixture.entities.ref_order.fields.customer_uuid", type: "ref", order: 20, nullable: true },
    { key: "carrier_uuid", label_key: "fixture.entities.ref_order.fields.carrier_uuid", type: "ref", order: 30, nullable: true },
  ],
  table: { default_view: "table", default_sort: { key: "note", dir: "asc" }, default_page_size: 25, page_size_options: [25] },
};
const CUSTOMER_META = {
  entity: "ref_customer",
  translation_key: "ref_customer",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "ragione_sociale",
  columns: [
    { key: "ragione_sociale", label_key: "fixture.entities.ref_customer.fields.ragione_sociale", type: "text", order: 10 },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [25] },
};
const CARRIER_META = {
  entity: "ref_carrier",
  translation_key: "ref_carrier",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "label",
  columns: [
    { key: "label", label_key: "fixture.entities.ref_carrier.fields.label", type: "text", order: 10 },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [25] },
};

export interface RefDisplayScenario {
  arrange?: { sql: string[] };
  op: { kind: "svc-list" | "svc-get"; uuid?: string };
}

/** Execute one complete scenario against the real entityService composition
 *  on live PG. Targets register FIRST (composite template on customer,
 *  single-token on carrier) — exactly how a brick boots its services; the
 *  ghost target is never built anywhere, so its degradation is structural. */
export async function executeRefDisplayScenario(pool: pg.Pool, scenario: RefDisplayScenario): Promise<Record<string, unknown>> {
  await resetRefDisplaySchema(pool);
  for (const stmt of scenario.arrange?.sql ?? []) {
    await pool.query(stmt.replaceAll("__SCHEMA__", RD_SCHEMA));
  }
  const dal = new Dal({
    connectionString: writeConnectionString(),
    schemas: [RD_SCHEMA],
    max: 2,
    statementTimeoutMs: 30000,
    applicationName: "fabric-spec-ref-display",
  });
  try {
    // registration order matters — targets first, then the referrer.
    dal.entityService({
      entity: RefCustomerEntity as never,
      actor: () => RD_ACTOR,
      display: "${ragione_sociale} (${codice})",
      list: { meta: CUSTOMER_META },
    } as never);
    dal.entityService({
      entity: RefCarrierEntity as never,
      actor: () => RD_ACTOR,
      display: "${label}",
      list: { meta: CARRIER_META },
    } as never);
    const orderSvc = dal.entityService({
      entity: RefOrderEntity as never,
      actor: () => RD_ACTOR,
      list: { meta: ORDER_META },
    } as never);
    const op = scenario.op;
    const result = op.kind === "svc-list"
      ? await (orderSvc as never as { list: (q: unknown) => Promise<unknown> }).list({ sort_key: "note", sort_dir: "asc" })
      : await (orderSvc as never as { get: (u: string) => Promise<unknown> }).get(op.uuid!);
    return { kind: "returned", result: projectRow(result), tables: await projectTables(pool) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return {
      kind: "thrown",
      error: `${e.name}: ${e.message}`,
      error_code: e.code ?? null,
      tables: await projectTables(pool),
    };
  } finally {
    await dal.close();
    await pool.query(`DROP SCHEMA IF EXISTS "${RD_SCHEMA}" CASCADE`);
  }
}

export { describeValue, maskWriteVolatileDeep };
