//! entity-meta conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust
//! derivation chain: the entity is declared in AUTHORING form through the
//! RS-W05 macro (never a hand-transcribed meta), the authored UX fragment
//! and the router declaration mirror the boilerplate brick sources, and
//! the served object is COMPUTED — with_column_constraints (dal merge)
//! then assemble_meta (sdk serving assembly). The harness byte-compares
//! order-sensitively; zero judgment here.

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;
use primebrick_sdk::entity_router::{assemble_meta, registered_actions, RouterConfig};

/// test_item — the conformance entity, mirroring the boilerplate
/// `test_item_entity.ts` in authoring form: Auditable+Deletable mixin
/// chain (capability injection, ancestor-first), uuid @Key with the
/// uuidv7() pin, name @Unique length-bound varchar, note plain nullable
/// text, enabled plain boolean. The meta derivation consumes THIS static
/// declaration — never a copied literal.
#[entity(table = "test_items", schema = "boilerplate", auditable, deletable)]
pub struct TestItemEntity {
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(length = 120)]
    pub name: String,
    pub note: Option<String>,
    pub enabled: bool,
}

/// The authored UX fragment — mirror of boilerplate `test-item.meta.ts`.
/// The brick author writes exactly this: domain column rows plus table
/// defaults. Every infrastructure column is machinery-derived, never
/// authored. Key order is the authored-file order — byte contract.
fn test_item_authored() -> Value {
    Value::object([
        ("entity".to_string(), Value::string("test_item")),
        ("translation_key".to_string(), Value::string("test_item")),
        ("entities_ns".to_string(), Value::string("boilerplate")),
        ("uid".to_string(), Value::string("uuid")),
        ("display_field".to_string(), Value::string("name")),
        (
            "columns".to_string(),
            Value::Array(vec![
                Value::object([
                    ("key".to_string(), Value::string("name")),
                    (
                        "label_key".to_string(),
                        Value::string("boilerplate.entities.test_item.fields.name"),
                    ),
                    ("type".to_string(), Value::string("text")),
                    ("order".to_string(), Value::Number(10.0)),
                ]),
                Value::object([
                    ("key".to_string(), Value::string("note")),
                    (
                        "label_key".to_string(),
                        Value::string("boilerplate.entities.test_item.fields.note"),
                    ),
                    ("type".to_string(), Value::string("text")),
                    ("order".to_string(), Value::Number(20.0)),
                ]),
                Value::object([
                    ("key".to_string(), Value::string("enabled")),
                    (
                        "label_key".to_string(),
                        Value::string("boilerplate.entities.test_item.fields.enabled"),
                    ),
                    ("type".to_string(), Value::string("boolean")),
                    ("order".to_string(), Value::Number(30.0)),
                ]),
            ]),
        ),
        (
            "table".to_string(),
            Value::object([
                ("default_view".to_string(), Value::string("table")),
                (
                    "default_sort".to_string(),
                    Value::object([
                        ("key".to_string(), Value::string("updated_at")),
                        ("dir".to_string(), Value::string("desc")),
                    ]),
                ),
                ("default_page_size".to_string(), Value::Number(25.0)),
                (
                    "page_size_options".to_string(),
                    Value::Array(vec![
                        Value::Number(10.0),
                        Value::Number(25.0),
                        Value::Number(50.0),
                    ]),
                ),
            ]),
        ),
    ])
}

/// The router declaration — mirror of boilerplate `entities-route.ts`:
/// readPerms [_authenticated_user], writePerms [_authenticated_admin];
/// purge/export/duplicate undeclared (no route → enabled:false served);
/// the service is NOT audit-trailed (collaboration enabled:false derives
/// from exactly this fact).
fn test_item_router_config(meta: Value) -> RouterConfig {
    let read = vec!["_authenticated_user".to_string()];
    let write = vec!["_authenticated_admin".to_string()];
    RouterConfig {
        entity_name: "test_item".to_string(),
        service_auditable: false,
        service_clonable: false,
        permissions: vec![
            ("meta".to_string(), Some(read.clone())),
            ("list".to_string(), Some(read.clone())),
            ("get".to_string(), Some(read)),
            ("create".to_string(), Some(write.clone())),
            ("update".to_string(), Some(write.clone())),
            ("delete".to_string(), Some(write.clone())),
            ("restore".to_string(), Some(write.clone())),
            ("audit".to_string(), Some(write.clone())),
            ("bulkDelete".to_string(), Some(write.clone())),
            ("bulkRestore".to_string(), Some(write.clone())),
            ("bulkUpdate".to_string(), Some(write)),
        ],
        duplicate_disabled: false,
        meta,
        custom_ops: Vec::new(),
        dict_facet: None,
        relation_facet: None,
        export: None,
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "meta-serve" => {
            let entity = input
                .as_object()
                .and_then(|o| o.get("entity"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if entity != "test_item" {
                return Err(format!("unknown entity {entity}"));
            }
            // the full derivation chain — (authored fragment, entity
            // declaration, router declaration) → the served entity meta.
            let merged = with_column_constraints(&test_item_authored(), &TestItemEntity::META)
                .map_err(|e| format!("{e}"))?;
            let cfg = test_item_router_config(merged);
            let registered = registered_actions(&cfg);
            let served = assemble_meta(&cfg, &registered)?;
            Ok(Value::object([
                ("k".to_string(), Value::string("entity-meta")),
                ("v".to_string(), served),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
