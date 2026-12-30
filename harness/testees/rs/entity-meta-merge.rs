//! entity-meta-merge conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust DAL
//! wire-meta merge machinery (primebrick-dal-pg meta_merge). Per
//! harness/testee-protocol.md meta-merge-run op: merge the authored fragment
//! with the fixture entity class facts, report the raw outcome — never mask,
//! never judge.
//!
//! The fixture entities mirror tools/meta-merge-fixture.ts in the authoring
//! vocabulary — explicit per-field audit markers in contract order, exactly
//! like the list-composition fixture; merge_secured carries the FLE
//! vocabulary (cold secured text column, hot+personal secured one) plus the
//! system-owned write-once erasure marker declared last, emission order
//! contractual.

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;

/// merge_item — canonical audit+deletable family, three domain columns.
#[allow(dead_code)]
#[entity(table = "merge_items", schema = "fixture")]
pub struct MergeItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "text")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 120)]
    pub name: String,
    #[column(pg_type = "text")]
    pub note: Option<String>,
    #[column(pg_type = "boolean", default_sql = "true")]
    pub enabled: bool,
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

/// merge_secured — the same family plus the FLE vocabulary: a cold secured
/// text column, a hot+personal secured one, and the write-once erasure
/// marker the meta collection auto-injects on secured entities — declared
/// explicitly here, last, emission order contractual.
#[allow(dead_code)]
#[entity(table = "merge_secured_items", schema = "fixture")]
pub struct MergeSecuredEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "text")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 120)]
    pub name: String,
    #[column(pg_type = "text")]
    pub note: Option<String>,
    #[column(pg_type = "text")]
    #[field_secured]
    pub secret_note: Option<String>,
    #[column(pg_type = "text")]
    #[field_secured(hot, personal_data)]
    pub hot_note: Option<String>,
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
    #[column(pg_type = "timestamptz", write_mode = "once")]
    pub anonymized_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
}

/// merge_seq — the seq-bound family: `doc_number` carries the @SequenceField
/// binding, so the merge derives format:"sequence" + system_generated +
/// seq.uuid/seq.name (`<table>.<field>`, deterministic uuid) and refuses every
/// hand-authored restatement. Mirrors MergeSeqEntity in
/// tools/meta-merge-fixture.ts.
#[allow(dead_code)]
#[entity(table = "merge_seq_items", schema = "fixture")]
pub struct MergeSeqEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "text")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 120)]
    pub name: String,
    #[sequence_field(pattern = "INV-{seq:5}", step = 1, start = 1)]
    #[column(pg_type = "varchar", length = 30)]
    pub doc_number: Option<String>,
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

/// merge_ref — the depends_on cascade family (residuo root 18): two
/// uuid columns carrying the `#[ref_entity]` class fact — `customer_uuid`
/// the cascade parent, `local_address_uuid` the dependent column a brick
/// author scopes with authored `depends_on`. The merge derives type:"ref" +
/// ref.entity on both and preserves the authored depends_on verbatim.
/// Mirrors MergeRefEntity in tools/meta-merge-fixture.ts.
#[allow(dead_code)]
#[entity(table = "merge_ref_items", schema = "fixture")]
pub struct MergeRefEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "text")]
    pub uuid: String,
    #[column(pg_type = "varchar", length = 120)]
    pub name: String,
    #[ref_entity("customer")]
    #[column(pg_type = "uuid")]
    pub customer_uuid: Option<String>,
    #[ref_entity("local_address")]
    #[column(pg_type = "uuid")]
    pub local_address_uuid: Option<String>,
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

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "meta-merge-run" => {
            let authored = obj_get(input, "authored").cloned().unwrap_or(Value::Null);
            let entity_key = obj_get(input, "entity").and_then(Value::as_str).unwrap_or("");
            let entity_meta = match entity_key {
                "merge_item" => &MergeItemEntity::META,
                "merge_secured" => &MergeSecuredEntity::META,
                "merge_seq" => &MergeSeqEntity::META,
                "merge_ref" => &MergeRefEntity::META,
                other => return Err(format!("unknown fixture entity {other}")),
            };
            let outcome = match with_column_constraints(&authored, entity_meta) {
                Ok(merged) => Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), merged),
                ]),
                Err(err) => {
                    // the merge errors are untyped Error instances in the
                    // reference — js_name Error, null code.
                    let js = err.js_name.unwrap_or("Error");
                    let code = match err.code {
                        Some(c) => Value::string(c),
                        None => Value::Null,
                    };
                    Value::object([
                        ("kind".to_string(), Value::string("thrown")),
                        ("error".to_string(), Value::string(format!("{js}: {}", err.message))),
                        ("error_code".to_string(), code),
                    ])
                }
            };
            Ok(Value::object([
                ("k".to_string(), Value::string("meta-merge-outcome")),
                ("v".to_string(), outcome),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
