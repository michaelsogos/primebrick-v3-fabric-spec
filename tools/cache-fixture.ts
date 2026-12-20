/**
 * cache-fixture — the ONE shared scenario-execution path for the
 * cache-runtime behavioral surface. Used by BOTH the golden extractor
 * (tools/extract-cache-runtime.ts) and the TS reference testee
 * (harness/testees/ts/cache-testee.ts): if the two paths diverge,
 * calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario contract
 * documented in harness/testee-protocol.md.
 *
 * The measured unit is the REAL production wiring — `withCache` wrapping a
 * real DAL Repository exactly as the BE's dal-gateway does it — on live PG
 * and live Redis. Redis isolation: logical database index 9 (never db 0,
 * which the dev BE uses) — flushed per scenario, nothing else can collide.
 *
 * Scenario shape:
 *   { arrange?: { sql: string[] }, cache_dead?: boolean,
 *     ops: [{ kind, entity?, uuid?, payload?, pre_sql?: string[] }] }
 * op kinds: findByUUID | add | update — pre_sql runs out-of-band SQL right
 * before the op (the bypass-the-cache truth injector).
 *
 * Outcome projection: { kind: <last op kind>, ops, warns, redis } where
 * redis carries sorted keys and parsed entries — the volatile etag is
 * projected as the constant `<etag>` (it derives from volatile content;
 * its shape, not its bytes, is the contract).
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  AuditableField,
  AuditableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { Repository, REPO_INTERNAL } from "../../primebrick-dal-v3/dist/repository/repository.js";
import { withCache } from "../../primebrick-v3-sdk/dist/cache/cached-repository.js";
import { Cached } from "../../primebrick-v3-sdk/dist/cache/cache-decorators.js";
import { RedisCachePort } from "../../primebrick-v3-sdk/dist/cache/redis-cache-port.js";
import { createClient, type RedisClientType } from "../../primebrick-v3-sdk/node_modules/redis/dist/index.js";
import {
  writeConnectionString,
  describeValue,
  maskWriteVolatileDeep,
} from "./write-fixture.ts";

export const CACHE_SCHEMA = "fabric_spec_cache";
export const CACHE_ACTOR = "fixture-actor";
/** Logical Redis db dedicated to the fixture — db 0 belongs to the dev BE. */
export const CACHE_REDIS_URL = "redis://127.0.0.1:6379/9";
const DEAD_REDIS_URL = "redis://127.0.0.1:6399/9";

@Cached(300_000)
@Entity("cache_items")
export class CacheItemEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255, nullable: false })
  name!: string;

  @Column({ pgType: "bigint", nullable: true })
  big_val?: bigint;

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

@Entity("plain_items")
export class PlainItemEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255, nullable: false })
  name!: string;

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

export function makeCachePool(): pg.Pool {
  return new pg.Pool({
    connectionString: writeConnectionString(),
    max: 2,
    options: `-c search_path=${CACHE_SCHEMA}`,
  });
}

export async function resetCacheSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${CACHE_SCHEMA}" CASCADE; CREATE SCHEMA "${CACHE_SCHEMA}"`);
  const auditCols = `created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL, version int4 DEFAULT 1 NOT NULL`;
  await pool.query(`
    CREATE TABLE "${CACHE_SCHEMA}".cache_items (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL DEFAULT uuidv7(),
      name varchar(255) NOT NULL,
      big_val bigint,
      ${auditCols}
    );
    CREATE UNIQUE INDEX cache_items_uuid_idx ON "${CACHE_SCHEMA}".cache_items (uuid);
    CREATE TABLE "${CACHE_SCHEMA}".plain_items (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid uuid NOT NULL DEFAULT uuidv7(),
      name varchar(255) NOT NULL,
      ${auditCols}
    );
    CREATE UNIQUE INDEX plain_items_uuid_idx ON "${CACHE_SCHEMA}".plain_items (uuid);
  `);
}

function projectRow(row: unknown): unknown {
  if (row == null) return null;
  if (typeof row !== "object") return describeValue(row);
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(row as object)) o[k] = describeValue((row as never)[k]);
  return o;
}

async function projectRedis(redis: RedisClientType): Promise<unknown> {
  const keys = (await redis.keys("dal:*")).sort();
  // entries as an ARRAY aligned with the sorted keys — object keys escape
  // the positional volatile masking (it walks values), values never do
  const entries: unknown[] = [];
  for (const k of keys) {
    const raw = await redis.get(k);
    if (raw === null) {
      entries.push({ key: k, entry: null });
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as { data?: unknown; etag?: unknown };
      entries.push({
        key: k,
        entry: {
          data: parsed.data ?? null,
          ...(parsed.etag !== undefined ? { etag: "<etag>" } : {}),
        },
      });
    } catch {
      entries.push({ key: k, entry: { raw } });
    }
  }
  return { keys, entries };
}

export interface CacheScenario {
  arrange?: { sql: string[] };
  cache_dead?: boolean;
  ops: {
    kind: "findByUUID" | "add" | "update";
    entity?: "cached" | "plain";
    uuid?: string;
    payload?: Record<string, unknown>;
    matchBy?: string;
    pre_sql?: string[];
  }[];
}

/** Execute one scenario against the real withCache wiring on live PG+Redis. */
export async function executeCacheScenario(pool: pg.Pool, scenario: CacheScenario): Promise<Record<string, unknown>> {
  await resetCacheSchema(pool);
  const redis: RedisClientType = createClient({ url: CACHE_REDIS_URL, socket: { connectTimeout: 2000 } });
  redis.on("error", () => {});
  await redis.connect();
  await redis.flushDb();
  try {
    for (const stmt of scenario.arrange?.sql ?? []) {
      await pool.query(stmt.replaceAll("__SCHEMA__", CACHE_SCHEMA));
    }
    const repo = new Repository(pool as never, REPO_INTERNAL);
    const warns: string[] = [];
    const logger = { warn: (m: string) => warns.push(String(m)), info: () => {} };
    let port: RedisCachePort;
    let deadClient: RedisClientType | null = null;
    if (scenario.cache_dead === true) {
      deadClient = createClient({
        url: DEAD_REDIS_URL,
        socket: { connectTimeout: 300, reconnectStrategy: false },
      });
      deadClient.on("error", () => {});
      port = new RedisCachePort(deadClient);
    } else {
      port = new RedisCachePort(redis);
    }
    const cachedRepo = withCache(repo as never, port, logger as never);

    const opsOut: Record<string, unknown>[] = [];
    try {
      for (const op of scenario.ops) {
        for (const stmt of op.pre_sql ?? []) {
          await pool.query(stmt.replaceAll("__SCHEMA__", CACHE_SCHEMA));
        }
        const cls = op.entity === "plain" ? PlainItemEntity : CacheItemEntity;
        try {
          let result: unknown;
          if (op.kind === "findByUUID") {
            result = await (cachedRepo as never as Repository).findByUUID(cls as never, op.uuid ?? "", undefined as never);
          } else if (op.kind === "add") {
            result = await (cachedRepo as never as Repository).add(cls as never, op.payload as never, { actor: CACHE_ACTOR } as never);
          } else {
            const opts: Record<string, unknown> = { actor: CACHE_ACTOR };
            if (op.matchBy) opts.matchBy = op.matchBy;
            result = await (cachedRepo as never as Repository).update(cls as never, op.payload as never, opts as never);
          }
          opsOut.push({ kind: "returned", result: projectRow(result) });
        } catch (err) {
          const e = err as Error & { code?: string };
          opsOut.push({ kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null });
          break;
        }
      }
      const last = opsOut[opsOut.length - 1] ?? { kind: "returned" };
      return {
        kind: last.kind,
        ops: opsOut,
        warns,
        redis: await projectRedis(redis),
      };
    } finally {
      await deadClient?.disconnect().catch(() => {});
    }
  } finally {
    await redis.flushDb().catch(() => {});
    await redis.disconnect().catch(() => {});
    await pool.query(`DROP SCHEMA IF EXISTS "${CACHE_SCHEMA}" CASCADE`).catch(() => {});
  }
}

export { describeValue, maskWriteVolatileDeep };
