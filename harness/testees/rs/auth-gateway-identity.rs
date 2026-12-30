//! auth-gateway-identity conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust units
//! (primebrick-sdk auth_gateway) — pure surface, no broker. Reports raw
//! outcomes projected onto the golden contract shape — never masks, never
//! judges. The cache cases rely on the catalog ordering contract exactly
//! like the reference testee: load-before-init MUST execute before any init
//! in this process — the module cache is global and irreversible by design.

use std::sync::{Arc, Mutex, OnceLock};

use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::auth_gateway::{
    deserialize_auth_user_from_headers, get_auth_config, init_auth_config, invalidate_auth_config,
    load_auth_config, serialize_auth_user_to_headers, verify_auth_gateway_resolved,
};

fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
    match RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())
    }) {
        Ok(r) => Ok(r),
        Err(e) => Err(e.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "auth-gateway-identity-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn fixture_auth_config() -> Value {
    Value::object([
        ("mode".to_string(), Value::string("GATEWAY")),
        (
            "gateway".to_string(),
            Value::object([("headers".to_string(), Value::Object(OrderedObject::new()))]),
        ),
    ])
}

fn outcome(entries: Vec<(&str, Value)>) -> Result<Value, String> {
    let mut obj = OrderedObject::new();
    obj.insert("kind", Value::string("returned"));
    for (k, v) in entries {
        obj.insert(k, v);
    }
    Ok(Value::object([
        ("k".to_string(), Value::string("auth-gateway-identity-outcome")),
        ("v".to_string(), Value::Object(obj)),
    ]))
}

/// Contract boundary projection — internal snake_case onto the golden shape:
/// TS field names isAdmin/isSystem, exact key order, absent locale stays absent.
fn project_user(user: &Value) -> Value {
    let get = |k: &str| obj_get(user, k).cloned().unwrap_or(Value::Null);
    let mut out = OrderedObject::new();
    out.insert("id", get("id"));
    out.insert("idp_code", get("idp_code"));
    out.insert("email", get("email"));
    out.insert("name", get("name"));
    out.insert("roles", get("roles"));
    out.insert("permissions", get("permissions"));
    out.insert("isAdmin", get("is_admin"));
    out.insert("isSystem", get("is_system"));
    out.insert("idp_org", get("idp_org"));
    out.insert("org_uuid", get("org_uuid"));
    out.insert("team_uuids", get("team_uuids"));
    out.insert("idp_username", get("idp_username"));
    if obj_get(user, "locale").is_some() {
        out.insert("locale", get("locale"));
    }
    Value::Object(out)
}

/// Input translation — the golden user shape (camelCase flags) onto the
/// internal snake_case representation. Absent keys stay absent.
fn user_from_input(data: &Value) -> Value {
    let mut out = OrderedObject::new();
    for (camel, snake) in [
        ("id", "id"),
        ("idp_code", "idp_code"),
        ("email", "email"),
        ("name", "name"),
        ("roles", "roles"),
        ("permissions", "permissions"),
        ("isAdmin", "is_admin"),
        ("isSystem", "is_system"),
        ("idp_org", "idp_org"),
        ("org_uuid", "org_uuid"),
        ("team_uuids", "team_uuids"),
        ("idp_username", "idp_username"),
        ("locale", "locale"),
    ] {
        if let Some(v) = obj_get(data, camel) {
            out.insert(snake, v.clone());
        }
    }
    Value::Object(out)
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let op = obj_get(input, "op_kind").and_then(|v| v.as_str()).unwrap_or("");

    match op {
        "cache_load_before_init" => {
            // MUST run before any init in this process — catalog ordering contract.
            let error = match load_auth_config().await {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            outcome(vec![("error", error)])
        }

        "cache_get_before_load" => {
            let port_val = Arc::new(Mutex::new(fixture_with_marker("v1-marker")));
            init_auth_config(fixture_port(port_val));
            let error = match get_auth_config() {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            outcome(vec![("error", error)])
        }

        "cache_load_invalidate_reload" => {
            let port_val = Arc::new(Mutex::new(fixture_with_marker("v1-marker")));
            init_auth_config(fixture_port(port_val.clone()));
            load_auth_config().await.map_err(|e| format!("load failed: {e}"))?;
            let loaded_first = marker_of_cache()?;
            // mutate the port behind the cache — the cache must NOT see it
            *port_val.lock().map_err(|e| e.to_string())? = fixture_with_marker("v2-marker");
            let stale_after_mutation = marker_of_cache()?;
            invalidate_auth_config();
            let error_after = match get_auth_config() {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            load_auth_config().await.map_err(|e| format!("reload failed: {e}"))?;
            let loaded_second = marker_of_cache()?;
            outcome(vec![
                ("loaded_first", loaded_first),
                ("stale_after_mutation", stale_after_mutation),
                ("error_after_invalidate", error_after),
                ("loaded_second", loaded_second),
            ])
        }

        "serialize" => {
            let user = user_from_input(obj_get(input, "user").unwrap_or(&Value::Null));
            let headers = serialize_auth_user_to_headers(&user, &fixture_auth_config());
            outcome(vec![("headers", headers)])
        }

        "deserialize" => {
            let headers = obj_get(input, "headers").cloned().unwrap_or(Value::Object(OrderedObject::new()));
            let user = deserialize_auth_user_from_headers(&headers, &fixture_auth_config());
            outcome(vec![("user", project_user(&user))])
        }

        "verify" => {
            let headers = obj_get(input, "headers").cloned().unwrap_or(Value::Object(OrderedObject::new()));
            match verify_auth_gateway_resolved(&headers, &fixture_auth_config()).await {
                Ok(user) => outcome(vec![
                    ("user", project_user(&user)),
                    ("error", Value::Null),
                    ("error_code", Value::Null),
                ]),
                Err(e) => outcome(vec![
                    ("user", Value::Null),
                    ("error", Value::string(e.message)),
                    ("error_code", Value::string(e.internal_code)),
                ]),
            }
        }

        other => Err(format!("unknown op_kind '{other}'")),
    }
}

fn fixture_with_marker(marker: &str) -> Value {
    let mut cfg = fixture_auth_config();
    if let Value::Object(ref mut o) = cfg {
        o.insert("roles_path", Value::string(marker));
    }
    cfg
}

fn fixture_port(port_val: Arc<Mutex<Value>>) -> primebrick_sdk::auth_gateway::AuthConfigPort {
    Arc::new(move || {
        let port_val = port_val.clone();
        Box::pin(async move { port_val.lock().expect("fixture port lock").clone() })
            as futures_util::future::BoxFuture<'static, Value>
    })
}

fn marker_of_cache() -> Result<Value, String> {
    let cfg = get_auth_config()?;
    Ok(obj_get(&cfg, "roles_path").cloned().unwrap_or(Value::Null))
}
