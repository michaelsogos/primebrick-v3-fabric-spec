//! entity-list-composition conformance adapter — protocol translation only,
//! zero reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! composition layer (primebrick-dal-pg entity_service + query_plane).
//! Per harness/testee-protocol.md list-composition-run op: reset the fixture
//! schema, execute the arrangement on live PG, invoke service.list, report
//! the raw captured outcome — never mask, never judge.
//!
//! The fixture scaffolding (schema DDL, arrangement, describe projection)
//! mirrors tools/list-composition-fixture.ts contractually; the
//! implementation under test is the composition layer, imported from the
//! sibling checkout SOURCE — never a copy. The fixture entity is declared in
//! the AUTHORING form — explicit per-field audit markers exactly like the TS
//! fixture's @AuditableField decorators (never the class-level mixin — the
//! declaration ORDER is the byte contract of the row projection).

use std::sync::OnceLock;

use primebrick_core::{OrderedObject, Value, ext_json_parse};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::{ServiceError, make_entity_service};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const LIST_SCHEMA: &str = "fabric_spec_list";
const LIST_ACTOR: &str = "fixture-actor";

/// list_item — the conformance entity, mirroring the TS fixture
/// declaration-for-declaration: every audit column EXPLICIT, in contract
/// order (id, uuid, domain, audit family, deletable family). The uuid
/// declaration carries pg_type "text" even though the physical DDL is uuid —
/// the mirrored fixture mismatch is contractual, never corrected.
#[allow(dead_code)]
#[entity(table = "list_items", schema = "fabric_spec_list")]
pub struct ListItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "text")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 255)]
    pub name: String,
    #[column(pg_type = "text")]
    pub description: Option<String>,
    #[column(pg_type = "boolean", default_sql = "true")]
    pub active: bool,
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
    #[deletable_field("deleted_at")]
    #[column(pg_type = "timestamptz")]
    pub deleted_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
    #[deletable_field("deleted_by")]
    #[column(pg_type = "text")]
    pub deleted_by: Option<String>,
}

/// LIST_ITEM_META — the authored UX fragment exactly as the TS fixture
/// carries it: domain columns only, active opted out of search.
const FIXTURE_META_JSON: &str = r#"{
  "entity": "list_item",
  "translation_key": "list_item",
  "entities_ns": "fixture",
  "uid": "uuid",
  "display_field": "name",
  "columns": [
    {"key": "name", "label_key": "fixture.entities.list_item.fields.name", "type": "text", "order": 10},
    {"key": "description", "label_key": "fixture.entities.list_item.fields.description", "type": "text", "order": 20, "nullable": true},
    {"key": "active", "label_key": "fixture.entities.list_item.fields.active", "type": "boolean", "order": 30, "searchable": false}
  ],
  "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]}
}"#;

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
        "list-composition-run" => {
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
        "DROP SCHEMA IF EXISTS \"{LIST_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{LIST_SCHEMA}\";
CREATE TABLE \"{LIST_SCHEMA}\".list_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid        uuid NOT NULL DEFAULT uuidv7(),
  name        varchar(255) NOT NULL,
  description text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  deleted_at  timestamptz,
  deleted_by  text
);
CREATE UNIQUE INDEX list_items_uuid_idx ON \"{LIST_SCHEMA}\".list_items (uuid);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

// ── describe projection — the reference tagging split, byte-contract ───────

/// bigint representation doctrine: the VERSION audit column plus the window
/// COUNT total are bigint-tagged in the wire projection — semantic knowledge
/// of the declaration, exactly like the python describer's bigint_keys.
fn describe_value(key: &str, value: &Value) -> Value {
    match value {
        Value::Object(obj) => {
            let mut out = OrderedObject::new();
            for (k, v) in obj.iter() {
                out.insert(k, describe_value(k, v));
            }
            Value::Object(out)
        }
        Value::Array(items) => {
            Value::Array(items.iter().map(|x| describe_value("", x)).collect())
        }
        other => {
            if key == "version" {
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

/// result-level projection: total is always bigint-tagged; rows elementwise.
fn describe_result(result: &Value) -> Value {
    let Some(obj) = result.as_object() else {
        return result.clone();
    };
    let mut out = OrderedObject::new();
    for (k, v) in obj.iter() {
        if k == "total" {
            let tagged = match v {
                Value::BigInt(i) => Value::object([
                    ("k".to_string(), Value::string("bigint")),
                    ("v".to_string(), Value::string(i.to_string())),
                ]),
                Value::Number(n) if n.fract() == 0.0 => Value::object([
                    ("k".to_string(), Value::string("bigint")),
                    ("v".to_string(), Value::string(format!("{}", *n as i64))),
                ]),
                other => other.clone(),
            };
            out.insert(k, tagged);
        } else {
            out.insert(k, describe_value(k, v));
        }
    }
    Value::Object(out)
}

fn format_error(err: &ServiceError) -> (String, Value) {
    (
        format!("{}: {}", err.js_name, err.message),
        Value::string(err.code),
    )
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
        for stmt in stmts.clone() {
            if let Some(text) = stmt.as_str() {
                let sql = text.replace("__SCHEMA__", LIST_SCHEMA);
                client
                    .batch_execute(&sql)
                    .await
                    .map_err(|e| bare_server_message(&e))?;
            }
        }
    }
    client
        .batch_execute(&format!("SET search_path TO \"{LIST_SCHEMA}\""))
        .await
        .map_err(|e| bare_server_message(&e))?;

    let outcome: Result<Value, String> = async {
        let meta = ext_json_parse(FIXTURE_META_JSON).map_err(|e| format!("fixture meta parse: {e}"))?;
        let service = make_entity_service(client, &ListItemEntity::META, meta, || LIST_ACTOR.to_string(), None)
            .map_err(|e| format!("{}: {}", e.js_name, e.message))?;
        let query = obj_get(input, "op")
            .and_then(|o| obj_get(o, "query"))
            .cloned()
            .unwrap_or(Value::object([]));
        match service.list(&query).await {
            Ok(result) => Ok(Value::object([
                ("kind".to_string(), Value::string("returned")),
                ("result".to_string(), describe_result(&result)),
            ])),
            Err(err) => {
                let (text, code) = format_error(&err);
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                ]))
            }
        }
    }
    .await;

    // teardown_sql — cleanup for arrange writes OUTSIDE the fixture schema
    // (e.g. public.service_registry rows), mirroring the reference executor:
    // same block, same finally position, same substitution.
    if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "teardown_sql")) {
        for stmt in stmts.clone() {
            if let Some(text) = stmt.as_str() {
                let sql = text.replace("__SCHEMA__", LIST_SCHEMA);
                let _ = client.batch_execute(&sql).await;
            }
        }
    }
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{LIST_SCHEMA}\" CASCADE"))
        .await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("list-composition-outcome")),
        ("v".to_string(), outcome),
    ]))
}
