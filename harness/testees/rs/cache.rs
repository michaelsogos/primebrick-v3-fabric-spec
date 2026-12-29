//! cache-runtime conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL rust cache
//! plane (primebrick-sdk cache/ — the withCache mirror) wrapping the REAL
//! DAL executor, against live PG + live Redis. Mirror of
//! harness/testees/py/cache-testee.py — same scenario vocabulary, same
//! outcome shapes, same byte-projection rules.
//!
//! Projection discipline (column-aware, byte-calibrated on the frozen
//! oracle): the reference pg driver carries int8 values as decimal strings
//! and the reference hydration converts ONLY the audit version column to a
//! true bigint — the oracle froze exactly that: `version` projects as the
//! tagged bigint descriptor on every path, `id`/`big_val` project as plain
//! decimal strings. Rust rows carry BigInt for int8 (the correct lossless
//! type); the projection adapts the REPRESENTATION, never the value.
//! Cache-hit datetime strings pass through plain — the degradation IS the
//! contract (Value::Instant only exists on the DB path).

use std::sync::OnceLock;

use primebrick_core::{OrderedObject, Value};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::executor::{DalError, write_meta_from_entity};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;
use primebrick_sdk::cache::plane::CachePlane;
use primebrick_sdk::cache::port::CacheEntityFacts;
use primebrick_sdk::cache::redis_port::RedisCachePort;

const CACHE_SCHEMA: &str = "fabric_spec_cache";
const CACHE_ACTOR: &str = "fixture-actor";
const CACHE_REDIS_URL: &str = "redis://127.0.0.1:6379/9";
const DEAD_REDIS_URL: &str = "redis://127.0.0.1:6399/9";

// ── fixture entities — byte-mirror of the python fixture: @cached(300s) on
//    cache_items, plain_items the non-cached control, auditable fields
//    WITHOUT audit trail (no audit table, no deleted_at). The cache fact is
//    a composition-level concern, never an entity declaration — exactly
//    like the reference. ─────────────────────────────────────────────────
#[allow(dead_code)]
#[entity(table = "cache_items", schema = "fabric_spec_cache", auditable)]
pub struct CacheItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub name: String,
    #[column(pg_type = "bigint")]
    pub big_val: Option<i64>,
}

#[allow(dead_code)]
#[entity(table = "plain_items", schema = "fabric_spec_cache", auditable)]
pub struct PlainItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub name: String,
}

struct Live {
    runtime: tokio::runtime::Runtime,
    client: tokio_postgres::Client,
}

static LIVE: OnceLock<Result<Live, String>> = OnceLock::new();

fn live() -> Result<&'static Live, String> {
    match LIVE.get_or_init(|| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        let client = runtime.block_on(async {
            let url = std::env::var("DATABASE_URL")
                .map_err(|_| "DATABASE_URL missing — fixture env undocumented".to_string())?;
            let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .map_err(|e| bare_server_message(&e))?;
            tokio::spawn(async move {
                let _ = connection.await;
            });
            Ok::<_, String>(client)
        })?;
        Ok(Live { runtime, client })
    }) {
        Ok(l) => Ok(l),
        Err(e) => Err(e.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "cache-run" => {
            let live = live()?;
            live.runtime.block_on(execute_scenario(&live.client, input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

async fn reset_schema(client: &tokio_postgres::Client) -> Result<(), String> {
    const AUDIT_COLS: &str = "created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL, updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL, version int4 DEFAULT 1 NOT NULL";
    let ddl = format!(
        "DROP SCHEMA IF EXISTS \"{CACHE_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{CACHE_SCHEMA}\";
CREATE TABLE \"{CACHE_SCHEMA}\".cache_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL DEFAULT uuidv7(),
  name varchar(255) NOT NULL,
  big_val bigint,
  {AUDIT_COLS}
);
CREATE UNIQUE INDEX cache_items_uuid_idx ON \"{CACHE_SCHEMA}\".cache_items (uuid);
CREATE TABLE \"{CACHE_SCHEMA}\".plain_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL DEFAULT uuidv7(),
  name varchar(255) NOT NULL,
  {AUDIT_COLS}
);
CREATE UNIQUE INDEX plain_items_uuid_idx ON \"{CACHE_SCHEMA}\".plain_items (uuid);"
    );
    client.batch_execute(&ddl).await.map_err(|e| bare_server_message(&e))
}

// ── projections — the column-aware byte contract ───────────────────────────

fn pg_type_of(meta: &primebrick_dal_pg::executor::WriteEntityMeta, name: &str) -> Option<String> {
    meta.by_name(name).map(|c| c.pg_type.clone())
}

fn is_int8ish(pg_type: Option<&str>) -> bool {
    matches!(pg_type, Some("int8") | Some("bigint"))
}

/// The int-or-bigint digit extraction — both value shapes adapt to decimal
/// text losslessly.
fn int_digits(v: &Value) -> Option<String> {
    match v {
        Value::BigInt(b) => Some(b.to_string()),
        Value::Number(n) if n.fract() == 0.0 => Some(format!("{}", *n as i64)),
        _ => None,
    }
}

/// Row projection for returned ops: version tags as bigint on every path
/// (the reference hydration froze that); other int8 columns adapt to the
/// reference driver's decimal-string shape; Instant tags as instant (DB
/// path only — cache-hit strings pass plain, the degradation contract).
fn project_op_value(
    meta: &primebrick_dal_pg::executor::WriteEntityMeta,
    name: &str,
    value: &Value,
) -> Value {
    match value {
        Value::Null => Value::Null,
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(primebrick_core::instant_iso_millis(t))),
        ]),
        other => {
            if name == "version" {
                if let Some(digits) = int_digits(other) {
                    return Value::object([
                        ("k".to_string(), Value::string("bigint")),
                        ("v".to_string(), Value::string(digits)),
                    ]);
                }
            }
            if is_int8ish(pg_type_of(meta, name).as_deref()) {
                if let Some(digits) = int_digits(other) {
                    return Value::string(digits);
                }
            }
            other.clone()
        }
    }
}

fn project_row(meta: &primebrick_dal_pg::executor::WriteEntityMeta, row: &OrderedObject) -> Value {
    let mut out = OrderedObject::new();
    for (k, v) in row.iter() {
        out.insert(k, project_op_value(meta, k, v));
    }
    Value::Object(out)
}

/// Entry-data projection inside redis entries — mirror of the py testee
/// project_redis: int8 non-version ints adapt to decimal strings, version
/// stays the plain-JSON parse (in rust the digit token round-trips as
/// BigInt whose serialization is the same bare digits — plain by bytes).
fn project_entry_data(meta: &primebrick_dal_pg::executor::WriteEntityMeta, data: &Value) -> Value {
    let Value::Object(obj) = data else {
        return data.clone();
    };
    let mut out = OrderedObject::new();
    for (k, v) in obj.iter() {
        let projected = if k != "version" && is_int8ish(pg_type_of(meta, k).as_deref()) {
            match int_digits(v) {
                Some(digits) => Value::string(digits),
                None => v.clone(),
            }
        } else {
            v.clone()
        };
        out.insert(k, projected);
    }
    Value::Object(out)
}

// ── redis fixture access — the raw mirror of cache-fixture.ts projectRedis ──

async fn redis_flush(conn: &mut redis::aio::MultiplexedConnection) -> Result<(), String> {
    redis::cmd("FLUSHDB")
        .query_async::<()>(conn)
        .await
        .map_err(|e| format!("redis flushdb failed: {e}"))
}

async fn connect_redis(url: &str) -> Result<redis::aio::MultiplexedConnection, String> {
    let client = redis::Client::open(url).map_err(|e| format!("redis client open failed: {e}"))?;
    client
        .get_multiplexed_async_connection()
        .await
        .map_err(|e| format!("redis connect failed: {e}"))
}

async fn project_redis(conn: &mut redis::aio::MultiplexedConnection) -> Result<Value, String> {
    use redis::AsyncCommands;
    let mut keys: Vec<String> = conn
        .keys("dal:*")
        .await
        .map_err(|e| format!("redis keys failed: {e}"))?;
    keys.sort();
    let cache_meta = write_meta_from_entity(&CacheItemEntity::META);
    let plain_meta = write_meta_from_entity(&PlainItemEntity::META);
    let mut entries = Vec::new();
    for key in &keys {
        let raw: Option<String> = conn.get(key).await.map_err(|e| format!("redis get failed: {e}"))?;
        let Some(text) = raw else {
            entries.push(Value::object([
                ("key".to_string(), Value::string(key)),
                ("entry".to_string(), Value::Null),
            ]));
            continue;
        };
        let table = key.split(':').nth(1).unwrap_or("").to_string();
        let meta = if table == "cache_items" { &cache_meta } else { &plain_meta };
        match primebrick_core::ext_json_parse(&text) {
            Ok(parsed) => {
                let mut entry = OrderedObject::new();
                let data = obj_get(&parsed, "data").cloned().unwrap_or(Value::Null);
                let projected = if matches!(data, Value::Object(_)) {
                    project_entry_data(meta, &data)
                } else {
                    data
                };
                entry.insert("data".to_string(), projected);
                if obj_get(&parsed, "etag").is_some() {
                    entry.insert("etag".to_string(), Value::string("<etag>"));
                }
                entries.push(Value::object([
                    ("key".to_string(), Value::string(key)),
                    ("entry".to_string(), Value::Object(entry)),
                ]));
            }
            Err(_) => {
                entries.push(Value::object([
                    ("key".to_string(), Value::string(key)),
                    (
                        "entry".to_string(),
                        Value::object([("raw".to_string(), Value::string(text))]),
                    ),
                ]));
            }
        }
    }
    Ok(Value::object([
        (
            "keys".to_string(),
            Value::Array(keys.iter().map(|k| Value::string(k)).collect()),
        ),
        ("entries".to_string(), Value::Array(entries)),
    ]))
}

fn format_error(err: &DalError) -> (String, Option<String>) {
    match (err.js_name, err.code) {
        (Some(js), code) => (format!("{js}: {}", err.message), code.map(|c| c.to_string())),
        (None, Some(sqlstate)) => (format!("error: {}", err.message), Some(sqlstate.to_string())),
        (None, None) => (format!("Error: {}", err.message), None),
    }
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let outcome = async {
        // redis fixture client — database 9, flushed before and after; the
        // plane port wraps the SAME url when alive, the dead port when the
        // scenario declares cache_dead (never connected, per-command failure
        // — the reference closed-client failure mode).
        let fixture_url = CACHE_REDIS_URL;
        let mut fixture_conn = connect_redis(fixture_url).await?;
        redis_flush(&mut fixture_conn).await?;

        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", CACHE_SCHEMA);
                    client.batch_execute(&sql).await.map_err(|e| bare_server_message(&e))?;
                }
            }
        }

        let cache_dead = obj_get(input, "cache_dead")
            .and_then(|v| if let Value::Bool(b) = v { Some(*b) } else { None })
            .unwrap_or(false);
        let plane_url = if cache_dead { DEAD_REDIS_URL } else { CACHE_REDIS_URL };
        let plane_client =
            redis::Client::open(plane_url).map_err(|e| format!("redis client open failed: {e}"))?;
        let port = RedisCachePort::new(plane_client);

        // the warns channel — the reference WarnLogger mirror
        let warns: std::sync::Arc<std::sync::Mutex<Vec<String>>> =
            std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let warn_sink = {
            let warns = warns.clone();
            std::sync::Arc::new(move |message: String| {
                warns.lock().expect("warns lock").push(message);
            }) as primebrick_sdk::cache::plane::WarnSink
        };

        // the cache facts — the composition-level mirror of @Cached(300_000)
        // on cache_items only; plain_items absent → passes through untouched.
        let mut facts = std::collections::HashMap::new();
        facts.insert(
            "cache_items".to_string(),
            CacheEntityFacts {
                entity_name: "CacheItemEntity".to_string(),
                ttl_ms: Some(300_000),
                cache_key_property: None,
            },
        );
        let plane = CachePlane::new(port, facts, warn_sink);

        let cache_meta = write_meta_from_entity(&CacheItemEntity::META);
        let plain_meta = write_meta_from_entity(&PlainItemEntity::META);

        let mut ops_out: Vec<Value> = Vec::new();
        if let Some(Value::Array(ops)) = obj_get(input, "ops") {
            for op in ops.clone() {
                if let Some(Value::Array(stmts)) = obj_get(&op, "pre_sql") {
                    for stmt in stmts.clone() {
                        if let Some(text) = stmt.as_str() {
                            let sql = text.replace("__SCHEMA__", CACHE_SCHEMA);
                            client
                                .batch_execute(&sql)
                                .await
                                .map_err(|e| bare_server_message(&e))?;
                        }
                    }
                }
                let is_plain = obj_get(&op, "entity").and_then(|v| v.as_str()) == Some("plain");
                let meta = if is_plain { &plain_meta } else { &cache_meta };
                let kind = obj_get(&op, "kind").and_then(|v| v.as_str()).unwrap_or("");
                let result: Result<Option<OrderedObject>, DalError> = match kind {
                    "findByUUID" => {
                        let uuid = obj_get(&op, "uuid").and_then(|v| v.as_str()).unwrap_or("");
                        plane.find_by_uuid(client, meta, uuid, false, None).await
                    }
                    "add" => {
                        let payload = match obj_get(&op, "payload") {
                            Some(Value::Object(entries)) => entries.clone(),
                            _ => OrderedObject::new(),
                        };
                        plane.add(client, meta, &payload, CACHE_ACTOR, None).await.map(Some)
                    }
                    "update" => {
                        let payload = match obj_get(&op, "payload") {
                            Some(Value::Object(entries)) => entries.clone(),
                            _ => OrderedObject::new(),
                        };
                        plane.update(client, meta, &payload, CACHE_ACTOR, None).await.map(Some)
                    }
                    other => return Err(format!("unknown op kind: {other}")),
                };
                match result {
                    Ok(Some(row)) => {
                        ops_out.push(Value::object([
                            ("kind".to_string(), Value::string("returned")),
                            ("result".to_string(), project_row(meta, &row)),
                        ]));
                    }
                    Ok(None) => {
                        ops_out.push(Value::object([
                            ("kind".to_string(), Value::string("returned")),
                            ("result".to_string(), Value::Null),
                        ]));
                    }
                    Err(err) => {
                        let (text, code) = format_error(&err);
                        let mut thrown = OrderedObject::new();
                        thrown.insert("kind".to_string(), Value::string("thrown"));
                        thrown.insert("error".to_string(), Value::string(text));
                        if let Some(c) = code {
                            thrown.insert("error_code".to_string(), Value::string(c));
                        }
                        ops_out.push(Value::Object(thrown));
                        break; // fixture contract: the scenario stops at the first throw
                    }
                }
            }
        }

        let warns_vec = warns.lock().expect("warns lock").clone();
        let redis_projection = project_redis(&mut fixture_conn).await?;
        let _ = redis_flush(&mut fixture_conn).await;

        // outcome contract (cache-fixture.ts:22): kind is the LAST op
        // disposition — never a constant.
        let last_kind = ops_out
            .last()
            .and_then(|o| obj_get(o, "kind"))
            .and_then(|v| v.as_str())
            .unwrap_or("returned")
            .to_string();
        Ok(Value::object([
            ("kind".to_string(), Value::string(last_kind)),
            ("ops".to_string(), Value::Array(ops_out)),
            (
                "warns".to_string(),
                Value::Array(warns_vec.iter().map(|w| Value::string(w)).collect()),
            ),
            ("redis".to_string(), redis_projection),
        ]))
    }
    .await;

    // leave no residue — cleanup always
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{CACHE_SCHEMA}\" CASCADE"))
        .await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("cache-outcome")),
        ("v".to_string(), outcome),
    ]))
}
