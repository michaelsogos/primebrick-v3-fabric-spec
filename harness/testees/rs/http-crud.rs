//! http-crud conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL rust chain:
//! make_entity_router production machinery + auth gateway deserialization +
//! RBAC permission derivation + envelope validation + the map_dal_error
//! server boundary — invoked server-less exactly like the TS reference
//! (tools/http-fixture.ts): fabricated transport, recording-backed
//! persistence on the sdk EntityService closure seam (the native mirror of
//! the reference duck-typed service — the seam exists by construction).
//!
//! The recording closures are the fixture-side double the TS recording-pool
//! plays one level down: content-truthful per query shape (RETURNING → the
//! fixture row in canonical write order, SELECT → the fixture row in read
//! order unless the arranged store is empty), and error paths construct the
//! SAME dal error facts the real service raises — through the dal's own
//! error vocabulary, never fixture-invented text. Reports raw wire outcomes
//! — never masks, never judges.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use primebrick_core::{OrderedObject, Value, ext_json_parse};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;
use primebrick_sdk::entity_router::{EntityService, EntitySchemas, RouterConfig, make_entity_router};
use primebrick_sdk::http_server::{HttpRequest, HttpResponse};

// ─── fixture entity — mirror of boilerplate test_item_entity.ts ─────────────
// Column order is the decorator REGISTRATION order: the Auditable mixin first
// (created_at/created_by/updated_at/updated_by/version), then Deletable
// (deleted_at/deleted_by), then the class body (uuid/name/note/enabled) —
// exactly the python fixture's EntityDecl mirror. created_by/updated_by/
// deleted_by carry the user_profile ref like the boilerplate declaration.
#[allow(dead_code)]
#[entity(table = "test_items", schema = "boilerplate")]
pub struct TestItemEntity {
    #[audit_field("created_at")]
    #[column(pg_type = "timestamptz")]
    pub created_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("created_by")]
    #[ref_entity("user_profile")]
    #[column(pg_type = "text")]
    pub created_by: String,
    #[audit_field("updated_at")]
    #[column(pg_type = "timestamptz")]
    pub updated_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("updated_by")]
    #[ref_entity("user_profile")]
    #[column(pg_type = "text")]
    pub updated_by: String,
    #[audit_field("version")]
    #[column(pg_type = "int4")]
    pub version: i32,
    #[deletable_field("deleted_at")]
    #[column(pg_type = "timestamptz")]
    pub deleted_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
    #[deletable_field("deleted_by")]
    #[ref_entity("user_profile")]
    #[column(pg_type = "text")]
    pub deleted_by: Option<String>,
    #[key]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(pg_type = "varchar", length = 120)]
    pub name: String,
    #[column(pg_type = "text")]
    pub note: Option<String>,
    #[column(pg_type = "boolean")]
    pub enabled: bool,
}

// ─── the fixture row — key order is contract ────────────────────────────────
// WRITE responses are canonical column order (audit group first — the
// RETURNING projection), READ responses are uuid-first domain order. Both
// transcribed from the golden vectors, never guessed.
fn fixture_values() -> Vec<(&'static str, Value)> {
    vec![
        ("uuid", Value::string("018e4f2a-1234-7000-8000-000000000042")),
        ("name", Value::string("fixture-item")),
        ("note", Value::Null),
        ("enabled", Value::Bool(true)),
        ("created_at", Value::string("2025-03-15T10:30:00.000Z")),
        ("created_by", Value::string("fixture-actor")),
        ("updated_at", Value::string("2025-03-15T10:30:00.000Z")),
        ("updated_by", Value::string("fixture-actor")),
        ("version", Value::Number(1.0)),
        ("deleted_at", Value::Null),
        ("deleted_by", Value::Null),
    ]
}

const WRITE_ORDER: [&str; 11] = [
    "created_at", "created_by", "updated_at", "updated_by", "version", "deleted_at", "deleted_by",
    "uuid", "name", "note", "enabled",
];
const READ_ORDER: [&str; 11] = [
    "uuid", "name", "note", "enabled", "created_at", "created_by", "updated_at", "updated_by",
    "version", "deleted_at", "deleted_by",
];

fn fixture_row(order: &[&str]) -> Value {
    let vals = fixture_values();
    let mut out = OrderedObject::new();
    for key in order {
        for (k, v) in &vals {
            if k == key {
                out.insert(*k, v.clone());
            }
        }
    }
    Value::Object(out)
}

// ─── the recording persistence double ───────────────────────────────────────
// Content-truthful per query shape, fixture rows only, zero wall-clock and
// zero randomness — the same truth the TS recording-pool answers at the SQL
// seam, answered here at the native service-closure seam.
struct RecordingStore {
    has_row: std::sync::atomic::AtomicBool,
}

impl RecordingStore {
    fn select(&self) -> Option<Value> {
        if self.has_row.load(std::sync::atomic::Ordering::SeqCst) {
            Some(fixture_row(&READ_ORDER))
        } else {
            None
        }
    }
    fn write_returning(&self) -> Value {
        // RETURNING → the fixture row in canonical write order, regardless of
        // input values — the responder is content-truthful to the shape,
        // never to the input.
        fixture_row(&WRITE_ORDER)
    }
}

/// The brick's own write-envelope schema — byte-exact mirror of entityBody
/// in boilerplate/src/controllers/http/entities-route.ts: strict, a
/// `translations` sibling is never accepted (piggyback translation writes are
/// gateway-owned), entity must be a non-array object, and the validated body
/// carries ONLY the entity key.
fn entity_body_schema(raw: Value) -> Result<Value, primebrick_sdk::rpc_router::ValidatorThrow> {
    let reject = || primebrick_sdk::rpc_router::ValidatorThrow {
        message: "Request body must be { entity: {...} }".to_string(),
        issues: None,
        preformed: None,
    };
    let Some(obj) = raw.as_object() else {
        return Err(reject());
    };
    if obj.get("translations").is_some() {
        return Err(reject());
    }
    let valid_entity = matches!(obj.get("entity"), Some(Value::Object(_)));
    if !valid_entity {
        return Err(reject());
    }
    let entity = obj.get("entity").cloned().unwrap_or(Value::Null);
    Ok(Value::object([("entity".to_string(), entity)]))
}

fn recording_service(store: Arc<RecordingStore>) -> EntityService {
    let entity_class = "TestItemEntity";

    let list_store = store.clone();
    let list = Arc::new(move |_q: Value| {
        let store = list_store.clone();
        Box::pin(async move {
            let rows = match store.select() {
                Some(row) => vec![row],
                None => vec![],
            };
            let total = rows.len() as f64;
            Ok(Value::object([
                ("rows".to_string(), Value::Array(rows)),
                ("page".to_string(), Value::Number(1.0)),
                ("page_size".to_string(), Value::Number(25.0)),
                ("total".to_string(), Value::Number(total)),
            ]))
        })
            as futures_util::future::BoxFuture<
                'static,
                Result<Value, primebrick_sdk::rpc_router::RouterError>,
            >
    });

    let get_store = store.clone();
    let get = Arc::new(move |_uuid: String| {
        let store = get_store.clone();
        Box::pin(async move {
            match store.select() {
                Some(row) => Ok(row),
                None => Err(dal_rethrow(
                    primebrick_dal_pg::executor::not_found_error(format!(
                        "The requested {entity_class} could not be found"
                    )),
                )),
            }
        })
            as futures_util::future::BoxFuture<
                'static,
                Result<Value, primebrick_sdk::rpc_router::RouterError>,
            >
    });

    let create_store = store.clone();
    let create = Arc::new(move |_entity: Value| {
        let store = create_store.clone();
        Box::pin(async move { Ok(store.write_returning()) })
            as futures_util::future::BoxFuture<
                'static,
                Result<Value, primebrick_sdk::rpc_router::RouterError>,
            >
    });

    let update_store = store.clone();
    let update = Arc::new(move |_args: (String, Value)| {
        let store = update_store.clone();
        Box::pin(async move {
            if store.select().is_none() {
                return Err(dal_rethrow(err03_fact(entity_class)));
            }
            Ok(store.write_returning())
        })
            as futures_util::future::BoxFuture<
                'static,
                Result<Value, primebrick_sdk::rpc_router::RouterError>,
            >
    });

    let delete_store = store.clone();
    let delete = Arc::new(move |_args: (String, i64, Option<Value>)| {
        let store = delete_store.clone();
        Box::pin(async move {
            if store.select().is_none() {
                return Err(dal_rethrow(err03_fact(entity_class)));
            }
            Ok(store.write_returning())
        })
            as futures_util::future::BoxFuture<
                'static,
                Result<Value, primebrick_sdk::rpc_router::RouterError>,
            >
    });

    EntityService {
        list: Some(list),
        get: Some(get),
        create: Some(create),
        update: Some(update),
        delete: Some(delete),
        clonable: false,
        auditable: false,
        ..Default::default()
    }
}

/// The ERR03 dal fact constructed through the dal's own error vocabulary —
/// the same bytes the real service raises on a vanished row, never
/// fixture-invented text.
fn err03_fact(entity_class: &str) -> primebrick_dal_pg::executor::DalError {
    primebrick_dal_pg::executor::record_vanished_error(format!(
        "Entity {entity_class}: record vanished — the row was deleted by another writer between read and write."
    ))
}

/// Bridge the dal error into the rethrow channel — the reference raises the
/// dal error through the exception plane and the boundary maps it; the
/// closure carries js_name+code verbatim in the PipelineError so the
/// testee boundary reconstructs the same DalErrorFact the production
/// wiring would carry.
fn dal_rethrow(err: primebrick_dal_pg::executor::DalError) -> primebrick_sdk::rpc_router::RouterError {
    primebrick_sdk::rpc_router::RouterError::Other(primebrick_sdk::http_server::PipelineError {
        type_name: err.js_name.unwrap_or("Error").to_string(),
        message: err.message.clone(),
        internal_code: err.code.map(str::to_string),
        detail: err.detail.clone().map(primebrick_core::Value::Str),
        status: None,
    })
}

// ─── user headers — RBAC is part of the wire contract ───────────────────────
fn user_headers(profile: &str) -> HashMap<String, String> {
    let mut h = HashMap::new();
    h.insert("content-type".to_string(), "application/json".to_string());
    if profile == "none" {
        return h;
    }
    let admin = profile == "admin";
    h.insert(
        "x-user-id".to_string(),
        if admin {
            "018e4f2a-0000-7000-8000-0000000000ad"
        } else {
            "018e4f2a-0000-7000-8000-0000000000us"
        }
        .to_string(),
    );
    h.insert(
        "x-user-email".to_string(),
        if admin {
            "admin@fixture.example"
        } else {
            "user@fixture.example"
        }
        .to_string(),
    );
    h.insert(
        "x-user-name".to_string(),
        if admin { "Fixture Admin" } else { "Fixture User" }.to_string(),
    );
    h.insert(
        "x-user-roles".to_string(),
        if admin { "admin" } else { "user" }.to_string(),
    );
    h.insert("x-user-idp-code".to_string(), "fixture-idp".to_string());
    h.insert("x-user-permissions".to_string(), "".to_string());
    h.insert("x-user-is-admin".to_string(), admin.to_string());
    h.insert("x-user-is-system".to_string(), "false".to_string());
    h
}

// ─── boot — auth config + the derivation chain, once per process ────────────
struct Boot {
    runtime: tokio::runtime::Runtime,
    handler: primebrick_sdk::http_server::RouteHandler,
    store: Arc<RecordingStore>,
}

fn fixture_auth_config() -> Value {
    let mut gateway = OrderedObject::new();
    gateway.insert("headers", Value::object([]));
    let mut oidc = OrderedObject::new();
    oidc.insert("client_id", Value::string("fixture"));
    let mut root = OrderedObject::new();
    root.insert("mode", Value::string("gateway"));
    root.insert("roles_path", Value::string("roles"));
    root.insert("oidc", Value::Object(oidc));
    root.insert("gateway", Value::Object(gateway));
    root.insert("enable_email_verification_check", Value::Bool(false));
    root.insert("enable_webauthn", Value::Bool(false));
    root.insert("passkey_required", Value::Bool(false));
    root.insert("enable_mfa", Value::Bool(false));
    Value::Object(root)
}

fn authored_fragment() -> Value {
    ext_json_parse(
        r#"{
        "entity": "test_item",
        "translation_key": "test_item",
        "entities_ns": "boilerplate",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
          {"key": "name", "label_key": "boilerplate.entities.test_item.fields.name", "type": "text", "order": 10},
          {"key": "note", "label_key": "boilerplate.entities.test_item.fields.note", "type": "text", "order": 20},
          {"key": "enabled", "label_key": "boilerplate.entities.test_item.fields.enabled", "type": "boolean", "order": 30}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]}
    }"#,
    )
    .expect("authored fragment parse")
}

static BOOT: OnceLock<Result<Boot, String>> = OnceLock::new();

fn boot() -> Result<&'static Boot, String> {
    match BOOT.get_or_init(|| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;

        // auth bootstrap — the same fixture config the route-* surfaces
        // measure: gateway mode, zero MFA/webauthn planes.
        primebrick_sdk::auth_gateway::init_auth_config(std::sync::Arc::new(move || {
            Box::pin(async move { fixture_auth_config() })
                as futures_util::future::BoxFuture<'static, Value>
        }));
        runtime.block_on(async {
            primebrick_sdk::auth_gateway::load_auth_config()
                .await
                .map_err(|e| format!("auth config load: {e}"))?;
            Ok::<(), String>(())
        })?;

        // the derivation chain — the REAL merge machinery over the fixture
        // entity, exactly like a brick composes at boot.
        let merged = with_column_constraints(&authored_fragment(), &TestItemEntity::META)
            .map_err(|e| format!("meta composition: {}", e.message))?;

        let store = Arc::new(RecordingStore {
            has_row: std::sync::atomic::AtomicBool::new(true),
        });
        let service = recording_service(store.clone());

        // read perms = authenticated user, write perms = authenticated admin
        // — mirror of the boilerplate entities-route.ts sentinel split.
        let read = vec!["_authenticated_user".to_string()];
        let write = vec!["_authenticated_admin".to_string()];
        let cfg = RouterConfig {
            entity_name: "test_item".to_string(),
            service_auditable: false,
            service_clonable: false,
            permissions: vec![
                ("meta".to_string(), Some(read.clone())),
                ("list".to_string(), Some(read.clone())),
                ("get".to_string(), Some(read.clone())),
                ("create".to_string(), Some(write.clone())),
                ("update".to_string(), Some(write.clone())),
                ("delete".to_string(), Some(write.clone())),
                ("restore".to_string(), Some(write.clone())),
                ("audit".to_string(), Some(write.clone())),
                ("bulkDelete".to_string(), Some(write.clone())),
                ("bulkRestore".to_string(), Some(write.clone())),
                ("bulkUpdate".to_string(), Some(write.clone())),
            ],
            duplicate_disabled: false,
            meta: merged,
            custom_ops: vec![],
            dict_facet: None,
            relation_facet: None,
            export: None,
        };
        let handler = make_entity_router(
            &cfg,
            service,
            EntitySchemas {
                list_query: None,
                export_query: None,
                create_body: Some(Arc::new(entity_body_schema)),
                update_body: Some(Arc::new(entity_body_schema)),
            },
        )
        .map_err(|e| format!("router construction: {}", e.message))?;
        Ok(Boot {
            runtime,
            handler,
            store,
        })
    }) {
        Ok(b) => Ok(b),
        Err(e) => Err(e.clone()),
    }
}

// ─── invoke — one wire request through the real chain ───────────────────────
fn invoke(input: &Value) -> Result<Value, String> {
    let boot = boot()?;
    let method = input
        .as_object()
        .and_then(|o| o.get("method"))
        .and_then(Value::as_str)
        .unwrap_or("GET");
    let path = input
        .as_object()
        .and_then(|o| o.get("path"))
        .and_then(Value::as_str)
        .unwrap_or("/");
    let user = input
        .as_object()
        .and_then(|o| o.get("user"))
        .and_then(Value::as_str)
        .unwrap_or("none");
    let store_mode = input
        .as_object()
        .and_then(|o| o.get("store"))
        .and_then(Value::as_str)
        .unwrap_or("empty");
    boot.store
        .has_row
        .store(store_mode != "empty", std::sync::atomic::Ordering::SeqCst);

    let body_text = match input.as_object().and_then(|o| o.get("body")) {
        Some(b) => Some(primebrick_core::ext_json_stringify(b, None)),
        None => None,
    };
    let headers = user_headers(user);
    let req = HttpRequest::new(
        method,
        path,
        headers,
        body_text.map(|t| t.into_bytes()).unwrap_or_default(),
    );

    let handler = boot.handler.clone();
    let result = boot.runtime.block_on(async move {
        let res = HttpResponse::default();
        handler(req, res).await
    });

    match result {
        Ok((res, matched)) => {
            if !matched {
                return Err(format!("route not matched: {method} {path}"));
            }
            let status = res.status.unwrap_or(0);
            let text = String::from_utf8_lossy(&res.body).to_string();
            let body = ext_json_parse(&text).unwrap_or(Value::string(text.clone()));
            Ok(Value::object([
                ("status".to_string(), Value::Number(status as f64)),
                ("body".to_string(), body),
            ]))
        }
        Err(pipeline) => {
            // the boundary — the RFC 7807 mapping lives one layer up exactly
            // like createHttpServer: server-less invocation applies the SAME
            // shared mapper the server uses (never reimplemented).
            let fact = primebrick_sdk::dal_error_mapper::DalErrorFact {
                message: pipeline.message.clone(),
                code: pipeline.internal_code.clone(),
                detail: None,
            };
            if let Some(mapped) =
                primebrick_sdk::dal_error_mapper::map_dal_error(&fact, Some(path))
            {
                return Ok(Value::object([
                    ("status".to_string(), Value::Number(mapped.status as f64)),
                    ("body".to_string(), mapped.body),
                ]));
            }
            Err(format!(
                "unmapped pipeline error {}: {}",
                pipeline.type_name, pipeline.message
            ))
        }
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "http-serve" => {
            let v = invoke(input)?;
            Ok(Value::object([
                ("k".to_string(), Value::string("http-response")),
                ("v".to_string(), v),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
