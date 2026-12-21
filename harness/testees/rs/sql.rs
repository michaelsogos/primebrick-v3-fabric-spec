//! sql-generation conformance adapter — protocol translation only, zero
//! reimplementation. The measured unit is the REAL Rust generation chain:
//! TestItemEntity declared in the authoring-macro form (mirroring the
//! boilerplate reference declaration-for-declaration), the compile-time meta
//! consumed by the dal-rs pure builders, the transcript reported verbatim —
//! the mask rule lives runner-side, never here.

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::sqlgen::{self, Step};
use primebrick_dal_pg::time::OffsetDateTime;

/// test_item — the conformance entity, mirroring
/// primebrick-us-v3/boilerplate test_item_entity.ts. `enabled` needs no
/// explicit pg_type: Rust `bool` infers `boolean` — the same resolution
/// the TS chain reaches through the annotation.
#[allow(dead_code)]
#[entity(table = "test_items", schema = "boilerplate", auditable, deletable)]
pub struct TestItemEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(length = 120, nullable = false)]
    pub name: String,
    #[column(nullable = true)]
    pub note: Option<String>,
    #[column(nullable = false)]
    pub enabled: bool,
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "sql-generate" => sql_generate(input),
        other => Err(format!("unknown op '{other}'")),
    }
}

fn sql_generate(input: &Value) -> Result<Value, String> {
    let obj = input.as_object().ok_or("sql-generate input must be an object")?;
    let entity_name = obj.get("entity").and_then(|v| v.as_str()).unwrap_or("");
    let operation = obj.get("operation").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if entity_name != "test_item" {
        return Err(format!("unknown entity {entity_name}"));
    }
    let args_raw = obj.get("args").cloned().unwrap_or(Value::Null);
    // args is a plain object of tagged descriptors (never a descriptor
    // itself) — materialize per key, mirroring materializeArgs in the
    // reference fixture.
    let args = {
        let Value::Object(entries) = &args_raw else {
            return Err("sql-generate args must be an object".to_string());
        };
        let mut out = primebrick_core::OrderedObject::new();
        for (key, item) in entries.iter() {
            out.insert(key, materialize(item)?);
        }
        Value::Object(out)
    };
    // the actor rides inside the materialized args exactly like the
    // reference fixture carries it — a plain string descriptor.
    let actor = args
        .as_object()
        .and_then(|o| o.get("actor"))
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default();
    let steps = sqlgen::generate(&TestItemEntity::META, &operation, &args, &actor)?;
    Ok(Value::object([
        ("k".to_string(), Value::string("sql-transcript")),
        ("v".to_string(), transcript_value(&steps)),
    ]))
}

fn transcript_value(steps: &[Step]) -> Value {
    Value::Array(
        steps
            .iter()
            .map(|s| {
                Value::object([
                    ("sql".to_string(), Value::string(&s.sql)),
                    (
                        "params".to_string(),
                        Value::Array(s.params.iter().map(describe).collect()),
                    ),
                ])
            })
            .collect(),
    )
}

/// Native value → tagged descriptor — same registry as the type-mapping
/// adapter, duplication deliberate: protocol plumbing is harness tooling,
/// never shared product surface.
fn describe(value: &Value) -> Value {
    match value {
        Value::Null => Value::object([("k".to_string(), Value::string("null"))]),
        Value::Bool(b) => Value::object([
            ("k".to_string(), Value::string("bool")),
            ("v".to_string(), Value::Bool(*b)),
        ]),
        Value::Number(n) => Value::object([
            ("k".to_string(), Value::string("number")),
            ("v".to_string(), Value::Number(*n)),
        ]),
        Value::BigInt(bi) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(bi.to_string())),
        ]),
        Value::Str(s) => Value::object([
            ("k".to_string(), Value::string("string")),
            ("v".to_string(), Value::string(s)),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            (
                "v".to_string(),
                Value::string(primebrick_core::instant_iso_millis(t)),
            ),
        ]),
        Value::Vector(v) => Value::object([
            ("k".to_string(), Value::string("vector")),
            (
                "v".to_string(),
                Value::Array(v.iter().map(|x| Value::Number(*x)).collect()),
            ),
        ]),
        Value::Bytes(bytes) => Value::object([
            ("k".to_string(), Value::string("bytea")),
            (
                "v".to_string(),
                Value::string(base64::Engine::encode(
                    &base64::engine::general_purpose::STANDARD,
                    bytes,
                )),
            ),
        ]),
        Value::Array(items) => Value::object([
            ("k".to_string(), Value::string("array")),
            ("v".to_string(), Value::Array(items.iter().map(describe).collect())),
        ]),
        Value::Object(obj) => {
            let mut entries = primebrick_core::OrderedObject::new();
            for (key, item) in obj.iter() {
                entries.insert(key, describe(item));
            }
            Value::object([
                ("k".to_string(), Value::string("object")),
                ("v".to_string(), Value::Object(entries)),
            ])
        },
    }
}

/// Tagged descriptor → native value — the mirror of describe, same
/// doctrine as the type-mapping adapter.
fn materialize(node: &Value) -> Result<Value, String> {
    let Value::Object(desc) = node else {
        return Err("descriptor must be an object".to_string());
    };
    let kind = desc.get("k").and_then(|v| v.as_str()).unwrap_or("");
    let v = desc.get("v").cloned().unwrap_or(Value::Null);
    Ok(match kind {
        "null" => Value::Null,
        "bool" | "number" | "string" => v,
        "bigint" => {
            let text = v.as_str().unwrap_or("");
            Value::BigInt(
                primebrick_core::BigInt::parse_bytes(text.as_bytes(), 10)
                    .ok_or_else(|| format!("invalid bigint descriptor '{text}'"))?,
            )
        },
        "decimal" => {
            let text = v.as_str().unwrap_or("");
            let stripped = text.strip_suffix('d').unwrap_or(text);
            Value::Decimal(
                primebrick_dal_pg::typemap::dec(stripped)
                    .map_err(|e| format!("invalid decimal descriptor: {e}"))?,
            )
        },
        "instant" => {
            let text = v.as_str().unwrap_or("");
            Value::Instant(
                primebrick_dal_pg::typemap::parse_iso_instant(text)
                    .map_err(|e| format!("invalid instant descriptor: {e}"))?,
            )
        },
        "vector" => {
            let Value::Array(items) = v else {
                return Err("vector descriptor v must be an array".to_string());
            };
            let mut out = Vec::new();
            for item in items {
                match item {
                    Value::Number(n) => out.push(n),
                    other => return Err(format!("vector element is not a number: {other:?}")),
                }
            }
            Value::Vector(out)
        },
        "bytea" => {
            let text = v.as_str().unwrap_or("");
            Value::Bytes(
                base64::Engine::decode(&base64::engine::general_purpose::STANDARD, text)
                    .map_err(|e| format!("invalid bytea descriptor: {e}"))?,
            )
        },
        "array" => {
            let Value::Array(items) = v else {
                return Err("array descriptor v must be an array".to_string());
            };
            let mut out = Vec::new();
            for item in items {
                out.push(materialize(&item)?);
            }
            Value::Array(out)
        },
        "object" => {
            let Value::Object(entries) = v else {
                return Err("object descriptor v must be an object".to_string());
            };
            let mut out = primebrick_core::OrderedObject::new();
            for (key, item) in entries.iter() {
                out.insert(key, materialize(item)?);
            }
            Value::Object(out)
        },
        other => return Err(format!("unknown descriptor kind '{other}'")),
    })
}
