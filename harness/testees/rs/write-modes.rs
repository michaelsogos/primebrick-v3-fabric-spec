//! write-modes conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! executor AND the real entity-service composition. Per
//! harness/testee-protocol.md write-modes-run op: execute the declared
//! scenario against live PG, report the raw captured outcome — never mask,
//! never judge (positional volatile masking is runner-side).
//!
//! The fixture scaffolding (schema DDL, arrangement, table projection)
//! mirrors tools/write-modes-fixture.ts contractually; the implementation
//! under test is the executor/composition, imported from the sibling
//! checkout SOURCE — never a copy. The fixture entity is declared in the
//! AUTHORING form (the RS-W05 macro) — writeMode facts ride the same
//! declaration the brick author writes.

use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::make_entity_service;
use primebrick_dal_pg::executor::{
    DalError, decode_row, execute_add, execute_find_by_uuid, execute_update, write_meta_from_entity,
};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const WM_SCHEMA: &str = "fabric_spec_wm";
const WM_ACTOR: &str = "fixture-actor";

/// write_mode_item — the conformance entity, mirroring the fixture
/// declaration-for-declaration: surrogate bigint key, uuid handle, audit
/// trail ON, plus the two writeMode facts under measurement — `codice`
/// write-once (nullable so the null-to-value first-set lifecycle is
/// expressible) and `secret_note` write-only.
#[allow(dead_code)]
#[entity(table = "write_mode_items", schema = "fabric_spec_wm", audit_trail)]
pub struct WriteModeItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub name: String,
    #[column(pg_type = "varchar", write_mode = "once")]
    pub codice: Option<String>,
    #[column(write_mode = "only")]
    pub secret_note: Option<String>,
    // audit fields declared EXPLICITLY in contract order — never the
    // `auditable` flag: capability injection precedes them in META (the
    // ancestor-first physical merge), while the service projection contract
    // is declaration order — own columns first, audit appended. The
    // list-composition fixture froze this same shape.
    #[audit_field("created_at")]
    #[column(pg_type = "timestamptz")]
    pub created_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("created_by")]
    #[column(pg_type = "text")]
    pub created_by: String,
    #[audit_field("updated_at")]
    #[column(pg_type = "timestamptz")]
    pub updated_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("updated_by")]
    #[column(pg_type = "text")]
    pub updated_by: String,
    #[audit_field("version")]
    #[column(pg_type = "int4")]
    pub version: i32,
}

/// minimal served meta — exactly the shape the service composition consumes
/// for list/get, mirroring the fixture WM_ITEM_META key-per-key. The
/// write-only exclusion is driven by the CLASS meta, never by this descriptor.
fn wm_item_meta() -> Value {
    primebrick_core::ext_json_parse(
        r#"{
        "entity": "write_mode_item",
        "translation_key": "write_mode_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": "fixture.entities.write_mode_item.fields.name", "type": "text", "order": 10},
            {"key": "codice", "label_key": "fixture.entities.write_mode_item.fields.codice", "type": "text", "order": 20, "nullable": true}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]}
    }"#,
    )
    .unwrap_or(Value::Null)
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
        "write-modes-run" => {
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
        "DROP SCHEMA IF EXISTS \"{WM_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{WM_SCHEMA}\";
CREATE TABLE \"{WM_SCHEMA}\".write_mode_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid        uuid NOT NULL DEFAULT uuidv7(),
  name        varchar(255) NOT NULL,
  codice      varchar(255),
  secret_note text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX write_mode_items_uuid_idx ON \"{WM_SCHEMA}\".write_mode_items (uuid);
CREATE TABLE \"{WM_SCHEMA}\".write_mode_items_audit (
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

fn project_result(
    meta: &primebrick_dal_pg::executor::WriteEntityMeta,
    result: &primebrick_core::OrderedObject,
) -> Value {
    let mut out = primebrick_core::OrderedObject::new();
    for (key, value) in result.iter() {
        let pg_type = meta.by_name(key).map(|c| c.pg_type.as_str());
        out.insert(key, describe_result_value(pg_type, value));
    }
    Value::Object(out)
}

// ── service-output projection — the reference describeValue tags by NATIVE
//    type (typeof x === "bigint"): the semantic rule the encode(decode) path
//    applies (column-pg-io — int8 storage OR the VERSION audit pin carries
//    the bigint runtime flavor) is reproduced here by schema knowledge, the
//    same edge the python mirror documents: a scalar int is enveloped when
//    its column is int8-storage OR carries the VERSION audit pin. `total` is
//    COUNT-backed — enveloped structurally; page/page_size are userland
//    numbers, never enveloped. Instants arrive as bare ISO strings already
//    (the DTO conversion edge) and pass through untouched. ─────────────────

fn svc_column_bigint_semantic(key: &str) -> bool {
    for c in WriteModeItemEntity::META.columns {
        if c.name == key {
            return matches!(c.pg_type, "int8" | "bigint") || c.audit == Some("version");
        }
    }
    false
}

fn bigint_envelope(digits: String) -> Value {
    Value::object([
        ("k".to_string(), Value::string("bigint")),
        ("v".to_string(), Value::string(digits)),
    ])
}

fn describe_svc_node(key: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|v| describe_svc_node(None, v))
                .collect(),
        ),
        Value::Object(obj) => {
            let mut out = primebrick_core::OrderedObject::new();
            for (k, v) in obj.iter() {
                out.insert(k, describe_svc_node(Some(k), v));
            }
            Value::Object(out)
        }
        other => {
            let bigintish = match key {
                Some("total") => true,
                Some(k) => svc_column_bigint_semantic(k),
                None => false,
            };
            if bigintish {
                match other {
                    Value::BigInt(i) => return bigint_envelope(i.to_string()),
                    Value::Number(n) if n.fract() == 0.0 => {
                        return bigint_envelope(format!("{}", *n as i64));
                    }
                    _ => {}
                }
            }
            other.clone()
        }
    }
}

async fn project_tables(client: &tokio_postgres::Client) -> Result<Value, String> {
    let items_sql = format!(
        "SELECT id, uuid, name, codice, secret_note, created_at, created_by, updated_at, updated_by, version FROM \"{WM_SCHEMA}\".write_mode_items ORDER BY id"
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
        "SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta FROM \"{WM_SCHEMA}\".write_mode_items_audit ORDER BY changed_at, entity_id, version"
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
        ("write_mode_items".to_string(), Value::Array(items)),
        ("write_mode_items_audit".to_string(), Value::Array(audit)),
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

fn format_svc_error(err: &primebrick_dal_pg::entity_service::ServiceError) -> (String, Value) {
    (
        format!("{}: {}", err.js_name, err.message),
        Value::string(err.code),
    )
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let outcome = async {
        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", WM_SCHEMA);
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
        let actor = obj_get(op, "actor")
            .and_then(|v| v.as_str())
            .unwrap_or(WM_ACTOR)
            .to_string();
        let uuid_arg = obj_get(op, "uuid")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let meta = write_meta_from_entity(&WriteModeItemEntity::META);

        // the operation plane split: executor writes/leaf-reads carry the
        // DalError shape; service compositions carry the ServiceError shape —
        // both render name+message+code, never masked.
        enum Outcome {
            Rows(primebrick_core::OrderedObject),
            Svc(Value),
            DalThrown(DalError),
            SvcThrown(primebrick_dal_pg::entity_service::ServiceError),
        }

        let outcome = match kind {
            "add" => match execute_add(client, &meta, &payload, &actor, None).await {
                Ok(raw) => Outcome::Rows(raw),
                Err(e) => Outcome::DalThrown(e),
            },
            "update" => match execute_update(client, &meta, &payload, &actor, None).await {
                Ok(raw) => Outcome::Rows(raw),
                Err(e) => Outcome::DalThrown(e),
            },
            "find-by-uuid" => {
                // the LEAF level — raw repository read through the gateway.
                // The write-only column IS returned here by design
                // (documented escape): censused honestly, never hidden.
                match execute_find_by_uuid(client, &meta, &uuid_arg, true, None).await {
                    Ok(Some(raw)) => Outcome::Rows(raw),
                    Ok(None) => Outcome::Rows(primebrick_core::OrderedObject::new()),
                    Err(e) => Outcome::DalThrown(e),
                }
            }
            "svc-list" | "svc-get" => {
                // the COMPOSED level — exactly how bricks obtain their service.
                let actor_supplied = actor.clone();
                let service = make_entity_service(
                    client,
                    &WriteModeItemEntity::META,
                    wm_item_meta(),
                    move || actor_supplied.clone(),
                    None,
                );
                match service {
                    Ok(svc) => {
                        if kind == "svc-list" {
                            match svc.list(&Value::object([])).await {
                                Ok(v) => Outcome::Svc(v),
                                Err(e) => Outcome::SvcThrown(e),
                            }
                        } else {
                            match svc.get(&uuid_arg).await {
                                Ok(v) => Outcome::Svc(v),
                                Err(e) => Outcome::SvcThrown(e),
                            }
                        }
                    }
                    Err(e) => Outcome::SvcThrown(e),
                }
            }
            other => return Err(format!("unknown op kind {other}")),
        };

        match outcome {
            Outcome::Rows(raw) => {
                let tables = project_tables(client).await?;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), project_result(&meta, &raw)),
                    ("tables".to_string(), tables),
                ]))
            }
            Outcome::Svc(v) => {
                let tables = project_tables(client).await?;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), describe_svc_node(None, &v)),
                    ("tables".to_string(), tables),
                ]))
            }
            Outcome::DalThrown(err) => {
                let (text, code) = format_error(&err);
                let tables = project_tables(client).await?;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                    ("tables".to_string(), tables),
                ]))
            }
            Outcome::SvcThrown(err) => {
                let (text, code) = format_svc_error(&err);
                let tables = project_tables(client).await?;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                    ("tables".to_string(), tables),
                ]))
            }
        }
    }
    .await;

    // leave no residue in the shared dev database — cleanup always
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{WM_SCHEMA}\" CASCADE"))
        .await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("write-modes-outcome")),
        ("v".to_string(), outcome),
    ]))
}
