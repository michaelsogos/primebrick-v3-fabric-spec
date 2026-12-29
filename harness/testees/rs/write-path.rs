//! write-path conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! write-path execution engine (primebrick-dal-pg executor). Per
//! harness/testee-protocol.md write-run op: execute the declared scenario
//! against live PG, report the raw captured outcome — never mask, never
//! judge (positional volatile masking is runner-side).
//!
//! The fixture scaffolding (schema DDL, arrangement, table projection)
//! mirrors tools/write-fixture.ts contractually; the implementation under
//! test is the executor, imported from the sibling checkout SOURCE — never
//! a copy. The fixture entity is declared in the AUTHORING form (the RS-W05
//! macro) — the write meta derived, never a hand-written inventory.

use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::executor::{
    DalError, decode_row, execute_add, execute_delete, execute_restore, execute_update,
    write_meta_from_entity,
};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const WRITE_SCHEMA: &str = "fabric_spec_write";

/// write_item — the conformance entity, mirroring the python fixture
/// declaration-for-declaration: surrogate bigint key, uuid handle, unique
/// name, unique nullable email, nullable description, audit trail ON.
#[allow(dead_code)]
#[entity(table = "write_items", schema = "fabric_spec_write", auditable, deletable, audit_trail)]
pub struct WriteItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(pg_type = "varchar")]
    pub name: String,
    #[unique]
    pub email: Option<String>,
    pub description: Option<String>,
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

fn tokio_spawn_logless(connection: tokio_postgres::Connection<tokio_postgres::Socket, tokio_postgres::tls::NoTlsStream>) {
    tokio::spawn(async move {
        let _ = connection.await;
    });
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "write-run" => {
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
    let ddl = format!(
        "DROP SCHEMA IF EXISTS \"{WRITE_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{WRITE_SCHEMA}\";
CREATE TABLE \"{WRITE_SCHEMA}\".write_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid        uuid NOT NULL DEFAULT uuidv7(),
  name        varchar(255) NOT NULL,
  email       text,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  deleted_at  timestamptz,
  deleted_by  text
);
CREATE UNIQUE INDEX write_items_uuid_idx ON \"{WRITE_SCHEMA}\".write_items (uuid);
CREATE UNIQUE INDEX write_items_email_idx ON \"{WRITE_SCHEMA}\".write_items (email);
CREATE TABLE \"{WRITE_SCHEMA}\".write_items_audit (
  uuid        uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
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

async fn project_tables(client: &tokio_postgres::Client) -> Result<Value, String> {
    let items_sql = format!(
        "SELECT id, uuid, name, email, description, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by FROM \"{WRITE_SCHEMA}\".write_items ORDER BY id"
    );
    let rows = client.query(&items_sql, &[]).await.map_err(|e| bare_server_message(&e))?;
    let mut items = Vec::new();
    for row in &rows {
        let raw = decode_row(row)?;
        let mut rec = primebrick_core::OrderedObject::new();
        for (k, v) in raw.iter() {
            rec.insert(k, describe_raw_value(v));
        }
        items.push(Value::Object(rec));
    }
    let audit_sql = format!(
        "SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta FROM \"{WRITE_SCHEMA}\".write_items_audit ORDER BY changed_at, entity_id, version"
    );
    let rows = client.query(&audit_sql, &[]).await.map_err(|e| bare_server_message(&e))?;
    let mut audit = Vec::new();
    for row in &rows {
        let raw = decode_row(row)?;
        let mut rec = primebrick_core::OrderedObject::new();
        for (k, v) in raw.iter() {
            if k == "delta" {
                // jsonb arrives pre-parsed; values are plain json — no tagging
                rec.insert(k, v.clone());
            } else {
                rec.insert(k, describe_raw_value(v));
            }
        }
        audit.push(Value::Object(rec));
    }
    Ok(Value::object([
        ("write_items".to_string(), Value::Array(items)),
        ("write_items_audit".to_string(), Value::Array(audit)),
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

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let outcome = async {
        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", WRITE_SCHEMA);
                    client
                        .batch_execute(&sql)
                        .await
                        .map_err(|e| bare_server_message(&e))?;
                }
            }
        }
        let op = obj_get(input, "op").ok_or("missing op")?;
        let kind = obj_get(op, "kind").and_then(|v| v.as_str()).unwrap_or("");
        let payload = match obj_get(op, "payload") {
            Some(Value::Object(entries)) => entries.clone(),
            _ => primebrick_core::OrderedObject::new(),
        };
        let actor = obj_get(op, "actor").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let meta = write_meta_from_entity(&WriteItemEntity::META);
        let result: Result<primebrick_core::OrderedObject, DalError> = match kind {
            "add" => execute_add(client, &meta, &payload, &actor, None).await,
            "update" => execute_update(client, &meta, &payload, &actor, None).await,
            "delete" => execute_delete(client, &meta, &payload, &actor).await,
            "restore" => execute_restore(client, &meta, &payload, &actor).await,
            other => return Err(format!("unknown op kind {other}")),
        };
        match result {
            Ok(raw) => {
                let tables = project_tables(client).await?;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), project_result(&meta, &raw)),
                    ("tables".to_string(), tables),
                ]))
            }
            Err(err) => {
                let (text, code) = format_error(&err);
                let tables = project_tables(client).await?;
                let entries = vec![
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                    ("tables".to_string(), tables),
                ];
                Ok(Value::object(entries))
            }
        }
    }
    .await;

    // leave no residue in the shared dev database — cleanup always
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{WRITE_SCHEMA}\" CASCADE"))
        .await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("write-outcome")),
        ("v".to_string(), outcome),
    ]))
}
