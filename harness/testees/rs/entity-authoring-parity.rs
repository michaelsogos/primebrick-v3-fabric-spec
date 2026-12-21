//! entity-authoring-parity conformance adapter — protocol translation only,
//! zero reimplementation. The measured unit is the REAL Rust authoring
//! chain: entities declared in the attribute-macro form, the compile-time
//! meta read through `PrimebrickEntity::META` — the exact counterpart of
//! the TS decorated-class + `getEntityPersistenceMeta` chain. The census
//! entities mirror tools/authoring-parity-fixture.ts declaration-for-
//! declaration; the projection emits the parity vocabulary in golden key
//! order (the runner's deepEqual is key-order sensitive by construction).

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::{ColumnMeta, EntityMeta, PrimebrickEntity};
use primebrick_dal_pg::time::OffsetDateTime;

// ── census entity 1 — full capability, the ratified shape + inference coverage
#[allow(dead_code)]
#[entity(table = "customer", schema = "crm", auditable, deletable)]
pub struct CustomerEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(length = 100, nullable = false)]
    pub vat_number: String,
    #[column(nullable = true)]
    pub notes: Option<String>,
    #[column(nullable = false)]
    pub label: String,
    #[column(nullable = false)]
    pub line_count: i64,
    #[column(nullable = false)]
    pub active: bool,
    #[column(nullable = false)]
    pub placed_at: OffsetDateTime,
}

// ── census entity 2 — audit-only composition (hard delete)
#[allow(dead_code)]
#[entity(table = "api_key", schema = "iam", auditable)]
pub struct ApiKeyEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(length = 16, nullable = false)]
    pub prefix: String,
}

// ── census entity 3 — capability-free composition
#[allow(dead_code)]
#[entity(table = "telemetry", schema = "ops")]
pub struct TelemetryEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "jsonb", nullable = false)]
    pub payload: String,
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "authoring-project" => authoring_project(input),
        other => Err(format!("unknown op '{other}'")),
    }
}

fn authoring_project(input: &Value) -> Result<Value, String> {
    let entity_key = input
        .as_object()
        .and_then(|o| o.get("entity"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let meta = match entity_key {
        "customer" => CustomerEntity::META,
        "apikey" => ApiKeyEntity::META,
        "telemetry" => TelemetryEntity::META,
        other => return Err(format!("unknown census entity {other}")),
    };
    Ok(Value::object([
        ("k".to_string(), Value::string("authoring-projection")),
        ("v".to_string(), project(&meta)),
    ]))
}

/// The canonical parity projection — golden key order is contractual
/// (deepEqual compares object keys positionally).
fn project(meta: &EntityMeta) -> Value {
    Value::object([
        ("entity_class".to_string(), Value::string(meta.entity_class)),
        ("table".to_string(), Value::string(meta.table)),
        ("schema".to_string(), Value::string(meta.schema)),
        (
            "columns".to_string(),
            Value::Array(meta.columns.iter().map(project_column).collect()),
        ),
    ])
}

fn project_column(c: &ColumnMeta) -> Value {
    Value::object([
        ("name".to_string(), Value::string(c.name)),
        ("pg_type".to_string(), Value::string(c.pg_type)),
        ("nullable".to_string(), Value::Bool(c.nullable)),
        ("key".to_string(), Value::Bool(c.key)),
        ("unique".to_string(), Value::Bool(c.unique)),
        ("audit".to_string(), opt_str(c.audit)),
        ("deletable".to_string(), opt_str(c.deletable)),
        ("ref".to_string(), opt_str(c.ref_entity)),
        ("default_sql".to_string(), opt_str(c.default_sql)),
        ("length".to_string(), opt_len(c.length)),
    ])
}

fn opt_str(v: Option<&'static str>) -> Value {
    match v {
        Some(s) => Value::string(s),
        None => Value::Null,
    }
}

fn opt_len(v: Option<u32>) -> Value {
    match v {
        Some(n) => Value::Number(f64::from(n)),
        None => Value::Null,
    }
}
