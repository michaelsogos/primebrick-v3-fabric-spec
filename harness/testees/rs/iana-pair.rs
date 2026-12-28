//! iana-pair-testee (rust) — thin stdin/stdout adapter over the REAL rust
//! validation stack for the datetime/zone pair-validation surface. Per
//! harness/testee-protocol.md iana-pair-run op.
//!
//! Mirror of the TS reference testee and the python operational mirror:
//! same fixture shape (the appointments entity — starts_at instant +
//! starts_at_tz zone partner, iana_of binding), same two-level outcome
//! projection (core check_entity_fields raw issues + http
//! entity_field_validator throw/return shape), same deterministic
//! string-only contract. The served meta derives through
//! with_column_constraints — class facts, never hand-authored.
//!
//! PURE surface — validation is a pure function of meta × wire entity, no
//! database involved: no runtime, no live client, deterministic by
//! construction.

use primebrick_core::Value;
use primebrick_core::field_validation::check_entity_fields;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;
use primebrick_sdk::entity_field_validator::validate_write_body;

// ── fixture entity — mirror of tools/iana-pair-fixture.ts and the python
//    byte-green mirror: an appointment-like record, `starts_at` the instant,
//    `starts_at_tz` its IANA zone partner (`iana_of` binding, both nullable
//    so every coherence shape is expressible), `title` the display field.
//    Audit fields declared explicitly in contract order — the write-modes /
//    ref-display fixtures froze this same shape. ───────────────────────────

#[allow(dead_code)]
#[entity(table = "iana_appointments")]
pub struct IanaAppointmentEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 255)]
    pub title: String,
    #[column(pg_type = "timestamptz", nullable)]
    pub starts_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
    #[iana_of("starts_at")]
    #[column(pg_type = "text", nullable)]
    pub starts_at_tz: Option<String>,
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

fn authored_meta() -> Value {
    primebrick_core::ext_json_parse(
        r#"{
        "entity": "iana_appointment",
        "translation_key": "iana_appointment",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "title",
        "columns": [
            {"key": "title", "label_key": "fixture.entities.iana_appointment.fields.title", "type": "text", "order": 10},
            {"key": "starts_at", "label_key": "fixture.entities.iana_appointment.fields.starts_at", "type": "datetime", "order": 20},
            {"key": "starts_at_tz", "label_key": "fixture.entities.iana_appointment.fields.starts_at_tz", "type": "text", "order": 30}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]}
    }"#,
    )
    .unwrap_or(Value::Null)
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

/// Execute one validation scenario through BOTH enforcement levels —
/// mirror of executeIanaPairScenario (iana-pair-fixture.ts:102-136).
/// Deterministic by construction: issues are plain string triples, the
/// http error shape is the exact ValidationError wire contract.
fn execute_scenario(input: &Value) -> Result<Value, String> {
    let meta = with_column_constraints(&authored_meta(), &IanaAppointmentEntity::META)
        .map_err(|e| format!("served meta derivation failed: {e}"))?;

    let op = obj_get(input, "op").ok_or("missing op")?;
    let phase = obj_get(op, "phase").and_then(Value::as_str).unwrap_or("");
    let partial = phase == "update";
    let entity = obj_get(op, "entity").cloned().unwrap_or(Value::Null);
    let entity_obj = entity
        .as_object()
        .ok_or("scenario op.entity is not an object")?;

    // ── core level — the raw predicate outcome. ─────────────────────────
    let issues = check_entity_fields(&meta, entity_obj, partial, None, &|name: &str| {
        jiff::tz::TimeZone::get(name).is_ok()
    });
    let issues_wire: Vec<Value> = issues
        .iter()
        .map(primebrick_core::field_validation::FieldIssue::to_wire)
        .collect();

    // ── http level — the wired validator envelope/throw shape. ──────────
    let body = Value::object([("entity".to_string(), entity.clone())]);
    let http = match validate_write_body(&meta, &body, partial) {
        Ok(result) => Value::object([
            ("kind".to_string(), Value::string("returned")),
            ("result".to_string(), result),
        ]),
        Err(err) => {
            let issues_extra = err
                .extra
                .as_ref()
                .and_then(|e| obj_get(e, "issues"))
                .cloned()
                .unwrap_or(Value::Null);
            Value::object([
                ("kind".to_string(), Value::string("thrown")),
                (
                    "error".to_string(),
                    Value::string(format!("ValidationError: {}", err.message)),
                ),
                ("error_code".to_string(), Value::string(err.internal_code)),
                ("issues".to_string(), issues_extra),
            ])
        }
    };

    let outcome = Value::object([
        (
            "core".to_string(),
            Value::object([("issues".to_string(), Value::Array(issues_wire))]),
        ),
        ("http".to_string(), http),
    ]);
    Ok(Value::object([
        ("k".to_string(), Value::string("iana-pair-outcome")),
        ("v".to_string(), outcome),
    ]))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "iana-pair-run" => execute_scenario(input),
        other => Err(format!("unknown op '{other}'")),
    }
}
