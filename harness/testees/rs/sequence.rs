//! sequence-runtime conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! sequence machinery (primebrick-dal-pg executor + sequence_runtime). Per
//! harness/testee-protocol.md sequence-run op: execute the declared
//! scenario against live PG, report the raw captured outcome — never mask,
//! never judge (positional volatile masking is runner-side).
//!
//! The fixture scaffolding (schema DDL, arrangement, table projection)
//! mirrors tools/sequence-fixture.ts contractually — through the byte-proven
//! python testee shape; the implementation under test is the executor,
//! imported from the sibling checkout SOURCE — never a copy.

use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::executor::{
    DalError, decode_row, execute_add, execute_update, write_meta_from_entity,
};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_derivation::sequence_bound_uuid;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const SEQ_SCHEMA: &str = "fabric_spec_seq";
const SEQ_ACTOR: &str = "fixture-actor";

/// seq_order — the conformance entity, mirroring the python fixture
/// declaration-for-declaration (the TS SeqOrderEntity authoring form):
/// surrogate bigint key, uuid handle, nullable note, non-null required_col,
/// nullable numero seq-bound with the exact field declaration of the
/// reference fixture.
#[allow(dead_code)]
#[entity(table = "seq_orders", schema = "fabric_spec_seq", auditable, audit_trail)]
pub struct SeqOrderEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    pub note: Option<String>,
    pub required_col: String,
    #[sequence_field(pattern = "ORD-{seq:5}", step = 1, start = 1, tz = "UTC")]
    pub numero: Option<String>,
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
                .map_err(|_| "DATABASE_URL missing — the harness passes it per the WP6 decision of record".to_string())?;
            let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .map_err(|e| bare_server_message(&e))?;
            tokio_spawn_logless(connection);
            Ok::<_, String>(client)
        })?;
        Ok(Live { runtime, client })
    }) {
        Ok(l) => Ok(l),
        Err(e) => Err(e.clone()),
    }
}

fn tokio_spawn_logless(
    connection: tokio_postgres::Connection<tokio_postgres::Socket, tokio_postgres::tls::NoTlsStream>,
) {
    tokio::spawn(async move {
        let _ = connection.await;
    });
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "sequence-run" => {
            let live = live()?;
            live.runtime.block_on(execute_scenario(&live.client, input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

/// The deterministic catalog uuid of the column's default binding —
/// directives name it without a lookup roundtrip (mirror of the TS
/// fixture's SEQ_NUMERO_UUID).
fn seq_numero_uuid() -> String {
    sequence_bound_uuid("seq_orders.numero")
}

const AUDIT_COLS: &str = "created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,\
 updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL,\
 version int4 DEFAULT 1 NOT NULL";

async fn reset_schema(client: &tokio_postgres::Client) -> Result<(), String> {
    let ddl = format!(
        "DROP SCHEMA IF EXISTS \"{SEQ_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{SEQ_SCHEMA}\";
CREATE TABLE \"{SEQ_SCHEMA}\".sequences (
  {AUDIT_COLS}, deleted_at timestamptz, deleted_by text,
  uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
  name varchar(100) NOT NULL, pattern text NOT NULL,
  step int8 DEFAULT 1 NOT NULL, start int8 DEFAULT 1 NOT NULL,
  tz varchar(100) DEFAULT 'UTC' NOT NULL,
  description_key varchar(200), sez varchar(200), sez2 varchar(200), sez3 varchar(200),
  binding_key varchar(130), revive_every varchar(30), revive_grace varchar(30), revive_slot varchar(10),
  expire_at timestamptz, switch_at timestamptz, default_from timestamptz,
  revived_from uuid, revived_at timestamptz, revived_by varchar(100)
);
CREATE TABLE \"{SEQ_SCHEMA}\".sequences_audit (
  uuid uuid NOT NULL DEFAULT uuidv7(), entity_uuid uuid NOT NULL, action text NOT NULL,
  changed_at timestamptz NOT NULL, changed_by text NOT NULL DEFAULT 'system',
  version integer NOT NULL, delta jsonb NOT NULL, PRIMARY KEY (uuid, changed_at)
);
CREATE TABLE \"{SEQ_SCHEMA}\".sequence_counters (
  {AUDIT_COLS},
  uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
  sequence_uuid uuid NOT NULL, period_key varchar(64) DEFAULT '' NOT NULL,
  partition_key varchar(255) DEFAULT '' NOT NULL, counter int8 NOT NULL,
  last_alloc_at timestamptz, last_alloc_by varchar(100), last_alloc_count int8
);
CREATE UNIQUE INDEX sequence_counters_identity ON \"{SEQ_SCHEMA}\".sequence_counters
  (sequence_uuid, period_key, partition_key);
CREATE TABLE \"{SEQ_SCHEMA}\".seq_orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL DEFAULT uuidv7(),
  note varchar(255) NOT NULL,
  required_col varchar(255) NOT NULL,
  numero varchar(50),
  {AUDIT_COLS}
);
CREATE UNIQUE INDEX seq_orders_uuid_idx ON \"{SEQ_SCHEMA}\".seq_orders (uuid);
CREATE TABLE \"{SEQ_SCHEMA}\".seq_orders_audit (
  uuid        uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  entity_id   bigint NOT NULL,
  entity_uuid uuid NOT NULL,
  action      text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  changed_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  delta       jsonb,
  changed_by_name text
);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

// ── projections — the reference tagging split, byte-contract ───────────────

fn instant_iso(t: &primebrick_dal_pg::time::OffsetDateTime) -> String {
    primebrick_core::instant_iso_millis(t)
}

/// Result-row projection: tagging decided by ENTITY META — version is
/// declared bigint-flavored and carries the tagged descriptor even though
/// the DDL column is integer.
fn describe_result_value(pg_type: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Null => Value::Null,
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(instant_iso(t))),
        ]),
        other => {
            let bigintish = matches!(pg_type, Some("int8") | Some("bigint"));
            if bigintish {
                match other {
                    Value::Number(n) if n.fract() == 0.0 => {
                        return Value::object([
                            ("k".to_string(), Value::string("bigint")),
                            ("v".to_string(), Value::string(format!("{}", *n as i64))),
                        ]);
                    }
                    Value::BigInt(i) => {
                        return Value::object([
                            ("k".to_string(), Value::string("bigint")),
                            ("v".to_string(), Value::string(i.to_string())),
                        ]);
                    }
                    _ => {}
                }
            }
            other.clone()
        }
    }
}

/// Table-row projection: tagging decided by the DRIVER-OID truth the decode
/// layer already captured — BigInt values (int8 columns) carry the bigint
/// descriptor, int4 stays a plain number, exactly like the reference split.
fn describe_raw_value(value: &Value) -> Value {
    match value {
        Value::Null => Value::Null,
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(instant_iso(t))),
        ]),
        Value::BigInt(i) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(i.to_string())),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        other => other.clone(),
    }
}

fn project_result(meta: &primebrick_dal_pg::executor::WriteEntityMeta, result: &primebrick_core::OrderedObject) -> Value {
    let mut out = primebrick_core::OrderedObject::new();
    for (key, value) in result.iter() {
        let pg_type = meta.by_name(key).map(|c| c.pg_type.as_str());
        out.insert(key, describe_result_value(pg_type, value));
    }
    Value::Object(out)
}

async fn rows_of(client: &tokio_postgres::Client, sql: &str) -> Result<Vec<Value>, String> {
    let rows = client.query(sql, &[]).await.map_err(|e| bare_server_message(&e))?;
    let mut out = Vec::new();
    for row in &rows {
        let raw = decode_row(row)?;
        let mut rec = primebrick_core::OrderedObject::new();
        for (k, v) in raw.iter() {
            rec.insert(k, describe_raw_value(v));
        }
        out.push(Value::Object(rec));
    }
    Ok(out)
}

async fn project_tables(client: &tokio_postgres::Client) -> Result<Value, String> {
    let orders = rows_of(
        client,
        &format!(
            "SELECT id, uuid, note, required_col, numero, created_at, created_by, updated_at, updated_by, version FROM \"{SEQ_SCHEMA}\".seq_orders ORDER BY id"
        ),
    )
    .await?;
    let sequences = rows_of(
        client,
        &format!(
            "SELECT uuid, name, pattern, step, start, tz, binding_key, created_at, created_by, version FROM \"{SEQ_SCHEMA}\".sequences ORDER BY created_at, name"
        ),
    )
    .await?;
    let counters = rows_of(
        client,
        &format!(
            "SELECT sequence_uuid, period_key, partition_key, counter, last_alloc_count, version FROM \"{SEQ_SCHEMA}\".sequence_counters ORDER BY sequence_uuid, period_key, partition_key"
        ),
    )
    .await?;
    Ok(Value::object([
        ("seq_orders".to_string(), Value::Array(orders)),
        ("sequences".to_string(), Value::Array(sequences)),
        ("sequence_counters".to_string(), Value::Array(counters)),
    ]))
}

fn format_error(err: &DalError) -> (String, Value) {
    match (err.js_name, err.code) {
        (Some(js), code) => {
            let text = format!("{js}: {}", err.message);
            let code_v = match code {
                Some(c) => Value::string(c),
                None => Value::Null,
            };
            (text, code_v)
        }
        (None, Some(sqlstate)) => (format!("error: {}", err.message), Value::string(sqlstate)),
        (None, None) => (format!("Error: {}", err.message), Value::Null),
    }
}

/// Mirror of the TS fixture revivePayload: step/start travel as decimal
/// strings on the wire (JSON carries no bigint) and revive to bigint; the
/// symbolic catalog uuid placeholder resolves to the deterministic binding
/// uuid — fixture-owned wire representation, identical in every port.
fn revive_payload(payload: &primebrick_core::OrderedObject) -> primebrick_core::OrderedObject {
    fn revive_value(key: Option<&str>, v: &Value) -> Value {
        match v {
            Value::Str(s) if s == "__SEQNUM_UUID__" => Value::string(seq_numero_uuid()),
            Value::Str(s)
                if matches!(key, Some("step") | Some("start"))
                    && !s.is_empty()
                    && s.bytes().all(|b| b.is_ascii_digit() || b == b'-')
                    && s.bytes().any(|b| b.is_ascii_digit()) =>
            {
                Value::BigInt(s.parse::<i64>().map(primebrick_core::BigInt::from).unwrap_or_else(|_| primebrick_core::BigInt::from(0)))
            }
            Value::Object(entries) => {
                let mut out = primebrick_core::OrderedObject::new();
                for (k, inner) in entries.iter() {
                    out.insert(k, revive_value(Some(k), inner));
                }
                Value::Object(out)
            }
            Value::Array(items) => {
                Value::Array(items.iter().map(|x| revive_value(None, x)).collect())
            }
            other => other.clone(),
        }
    }
    let mut out = primebrick_core::OrderedObject::new();
    for (k, v) in payload.iter() {
        out.insert(k, revive_value(Some(k), v));
    }
    out
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
        for stmt in stmts.clone() {
            if let Some(text) = stmt.as_str() {
                let sql = text
                    .replace("__SCHEMA__", SEQ_SCHEMA)
                    .replace("__SEQNUM_UUID__", &seq_numero_uuid());
                client
                    .batch_execute(&sql)
                    .await
                    .map_err(|e| bare_server_message(&e))?;
            }
        }
    }
    let meta = write_meta_from_entity(&SeqOrderEntity::META);
    let mut ops_out: Vec<Value> = Vec::new();
    let ops = match obj_get(input, "ops") {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    for op in &ops {
        let kind = obj_get(op, "kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let payload = match obj_get(op, "payload") {
            Some(Value::Object(entries)) => entries.clone(),
            _ => primebrick_core::OrderedObject::new(),
        };
        let payload = revive_payload(&payload);
        let result: Result<primebrick_core::OrderedObject, DalError> = match kind.as_str() {
            "add" => execute_add(client, &meta, &payload, SEQ_ACTOR, None).await,
            "update" => execute_update(client, &meta, &payload, SEQ_ACTOR, None).await,
            other => return Err(format!("unknown op kind {other}")),
        };
        match result {
            Ok(raw) => {
                ops_out.push(Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), project_result(&meta, &raw)),
                ]));
            }
            Err(err) => {
                let (text, code) = format_error(&err);
                ops_out.push(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                ]));
                break; // the throw ends the scenario — its shape IS the outcome
            }
        }
    }
    let last_kind = ops_out
        .last()
        .and_then(|v| obj_get(v, "kind"))
        .and_then(|v| v.as_str())
        .unwrap_or("returned")
        .to_string();
    let tables = project_tables(client).await?;
    // the scenario schema never outlives the scenario — cleanup is part of
    // the contract, on every exit path.
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{SEQ_SCHEMA}\" CASCADE"))
        .await;
    Ok(Value::object([
        ("k".to_string(), Value::string("sequence-outcome")),
        (
            "v".to_string(),
            Value::object([
                ("kind".to_string(), Value::string(last_kind)),
                ("ops".to_string(), Value::Array(ops_out)),
                ("tables".to_string(), tables),
            ]),
        ),
    ]))
}
