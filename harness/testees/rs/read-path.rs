//! read-path conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! read-path execution engine (primebrick-dal-pg executor). Per
//! harness/testee-protocol.md read-run op: execute the declared scenario
//! against live PG, report the raw captured outcome — never mask, never
//! judge (positional volatile masking is runner-side).
//!
//! The fixture scaffolding mirrors tools/read-fixture.ts contractually; the
//! implementation under test is the executor, imported from the sibling
//! checkout SOURCE — never a copy. The fixture entity is declared in the
//! AUTHORING form (the RS-W05 macro) — the read meta derived.

use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::executor::{
    ReadFilter, ReadSort, decode_row, execute_exists, execute_find, execute_find_all,
    execute_find_by_id, execute_find_by_page, execute_find_by_uuid, write_meta_from_entity,
};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const READ_SCHEMA: &str = "fabric_spec_read";

/// read_item — the conformance entity: the canonical shape PLUS typed columns
/// (numeric decimal revive, boolean, jsonb pass-through, date ISO-string pin).
#[allow(dead_code)]
#[entity(table = "read_items", schema = "fabric_spec_read", auditable, deletable, audit_trail)]
pub struct ReadItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub name: String,
    pub description: Option<String>,
    #[column(pg_type = "numeric")]
    pub price: Option<String>,
    pub active: Option<bool>,
    #[column(pg_type = "jsonb")]
    pub attrs: Option<String>,
    #[column(pg_type = "date")]
    pub day: Option<String>,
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
        "read-run" => {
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
        "DROP SCHEMA IF EXISTS \"{READ_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{READ_SCHEMA}\";
CREATE TABLE \"{READ_SCHEMA}\".read_items (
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
CREATE UNIQUE INDEX read_items_uuid_idx ON \"{READ_SCHEMA}\".read_items (uuid);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

// ── projections — the reference tagging split, byte-contract ───────────────

/// Result-row projection: tagging decided by ENTITY META — version is
/// declared bigint and carries the tagged descriptor even though the DDL
/// column is integer; numeric carries the decimal wire descriptor.
fn describe_result_value(pg_type: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Null => Value::Null,
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(primebrick_core::instant_iso_millis(t))),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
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

fn project_value(pg_type: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Null | Value::Bool(_) => value.clone(),
        Value::Object(entries) => {
            // {k,v}-shaped descriptors pass as-is; plain objects recurse
            let is_descriptor = entries.len() == 2 && entries.get("k").is_some() && entries.get("v").is_some();
            if is_descriptor {
                return value.clone();
            }
            let mut out = primebrick_core::OrderedObject::new();
            for (k, v) in entries.iter() {
                out.insert(k, project_value(None, v));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(|v| project_value(None, v)).collect()),
        other => describe_result_value(pg_type, other),
    }
}

fn project_row(meta: &primebrick_dal_pg::executor::WriteEntityMeta, row: &primebrick_core::OrderedObject) -> Value {
    let mut out = primebrick_core::OrderedObject::new();
    for (key, value) in row.iter() {
        let pg_type = meta.by_name(key).map(|c| c.pg_type.as_str());
        out.insert(key, project_value(pg_type, value));
    }
    Value::Object(out)
}

fn project_result(meta: &primebrick_dal_pg::executor::WriteEntityMeta, result: &ReadResult) -> Value {
    match result {
        ReadResult::None => Value::Null,
        ReadResult::Bool(b) => Value::Bool(*b),
        ReadResult::Rows(rows) => Value::Array(rows.iter().map(|r| project_row(meta, r)).collect()),
        ReadResult::Row(row) => project_row(meta, row),
        ReadResult::Page(rows, total) => Value::object([
            (
                "entities".to_string(),
                Value::Array(rows.iter().map(|r| project_row(meta, r)).collect()),
            ),
            (
                "total_records".to_string(),
                Value::object([
                    ("k".to_string(), Value::string("bigint")),
                    ("v".to_string(), Value::string(total.to_string())),
                ]),
            ),
        ]),
    }
}

enum ReadResult {
    None,
    Bool(bool),
    Row(primebrick_core::OrderedObject),
    Rows(Vec<primebrick_core::OrderedObject>),
    Page(Vec<primebrick_core::OrderedObject>, i64),
}

/// Tagged descriptor → live value — the inverse of describe, for filter
/// operands and lookup keys traveling inside scenario input.
fn materialize(value: &Value) -> Value {
    match value {
        Value::Object(entries) => {
            if let (Some(Value::Str(k)), Some(Value::Str(v))) = (entries.get("k"), entries.get("v")) {
                match k.as_str() {
                    "bigint" => {
                        if let Ok(n) = v.parse::<i64>() {
                            return Value::bigint(n);
                        }
                    }
                    "decimal" => {
                        return Value::string(v.strip_suffix('d').unwrap_or(v));
                    }
                    _ => {}
                }
            }
            let mut out = primebrick_core::OrderedObject::new();
            for (k2, v2) in entries.iter() {
                out.insert(k2, materialize(v2));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(materialize).collect()),
        other => other.clone(),
    }
}

fn read_filters(op: &Value) -> Vec<ReadFilter> {
    let mut out = Vec::new();
    if let Some(Value::Array(items)) = obj_get(op, "filters") {
        for f in items {
            if let Some(obj) = f.as_object() {
                let field = obj.get("field").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let fop = obj.get("op").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let value = obj.get("value").map(materialize).unwrap_or(Value::Null);
                let operand = obj.get("operand").and_then(|v| v.as_str()).unwrap_or("AND").to_string();
                out.push(ReadFilter { field, op: fop, value, operand });
            }
        }
    }
    out
}

fn read_sorting(op: &Value) -> Vec<ReadSort> {
    let mut out = Vec::new();
    if let Some(Value::Array(items)) = obj_get(op, "sorting") {
        for srt in items {
            if let Some(obj) = srt.as_object() {
                let field = obj.get("field").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let dir = obj.get("dir").and_then(|v| v.as_str()).unwrap_or("").to_string();
                out.push(ReadSort { field, dir });
            }
        }
    }
    out
}

fn as_i64(v: &Value) -> i64 {
    match v {
        Value::BigInt(i) => i.to_string().parse().unwrap_or(0),
        Value::Number(n) => *n as i64,
        Value::Str(t) => t.parse().unwrap_or(0),
        _ => 0,
    }
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let outcome = async {
        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", READ_SCHEMA);
                    client
                        .batch_execute(&sql)
                        .await
                        .map_err(|e| bare_server_message(&e))?;
                }
            }
        }
        let op = obj_get(input, "op").ok_or("missing op")?;
        let kind = obj_get(op, "kind").and_then(|v| v.as_str()).unwrap_or("");
        let deleted = obj_get(op, "deletedRecords").and_then(|v| v.as_str());
        let throw = match obj_get(op, "throwIfNotFound") {
            Some(Value::Bool(b)) => *b,
            _ => true,
        };
        let filters = read_filters(op);
        let sorting = read_sorting(op);
        let meta = write_meta_from_entity(&ReadItemEntity::META);

        let result: Result<ReadResult, primebrick_dal_pg::executor::DalError> = match kind {
            "find-by-uuid" => {
                let uuid = obj_get(op, "uuid").and_then(|v| v.as_str()).unwrap_or("").to_string();
                execute_find_by_uuid(client, &meta, &uuid, throw, deleted)
                    .await
                    .map(|r| match r {
                        Some(row) => ReadResult::Row(row),
                        None => ReadResult::None,
                    })
            }
            "find-by-id" => {
                let id = obj_get(op, "id").map(materialize).unwrap_or(Value::Null);
                execute_find_by_id(client, &meta, &id, throw, deleted)
                    .await
                    .map(|r| match r {
                        Some(row) => ReadResult::Row(row),
                        None => ReadResult::None,
                    })
            }
            "find" => execute_find(client, &meta, &filters, &sorting, throw, deleted)
                .await
                .map(|r| match r {
                    Some(row) => ReadResult::Row(row),
                    None => ReadResult::None,
                }),
            "find-all" => execute_find_all(client, &meta, &filters, &sorting, deleted)
                .await
                .map(ReadResult::Rows),
            "find-by-page" => {
                let page = obj_get(op, "page").map(as_i64).unwrap_or(1);
                let rpp = obj_get(op, "recordsPerPage").map(as_i64).unwrap_or(0);
                execute_find_by_page(client, &meta, page, rpp, &filters, &sorting, deleted)
                    .await
                    .map(|(rows, total)| ReadResult::Page(rows, total))
            }
            "exists" => execute_exists(client, &meta, &filters, deleted)
                .await
                .map(ReadResult::Bool),
            other => return Err(format!("unknown op kind {other}")),
        };

        match result {
            Ok(r) => Ok(Value::object([
                ("kind".to_string(), Value::string("returned")),
                ("result".to_string(), project_result(&meta, &r)),
            ])),
            Err(err) => {
                let js = err.js_name.unwrap_or("Error");
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(format!("{js}: {}", err.message))),
                    (
                        "error_code".to_string(),
                        match err.code {
                            Some(c) => Value::string(c),
                            None => Value::Null,
                        },
                    ),
                ]))
            }
        }
    }
    .await;

    // leave no residue in the shared dev database — cleanup always
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{READ_SCHEMA}\" CASCADE"))
        .await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("read-outcome")),
        ("v".to_string(), outcome),
    ]))
}
