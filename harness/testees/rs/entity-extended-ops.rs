//! entity-extended-ops conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust make_entity_router
//! composed on the REAL Rust rpc router + http server. Same scenario-
//! execution semantics as the reference fixture: echo service, gateway
//! identity headers via the real serializer, admin RBAC bypass (already
//! measured semantics). Never masks, never judges.

use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value, ext_json_parse};
use primebrick_sdk::auth_gateway::{
    serialize_auth_user_to_headers,
};
use primebrick_sdk::entity_router::{
    EntitySchemas, EntityService, RouterConfig, make_entity_router,
};
use primebrick_sdk::http_server::{ServerConfig, create_http_server};
use primebrick_sdk::rpc_router::RouterError;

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
        "entity-extended-ops-run" => {
            let rt = runtime()?;
            rt.block_on(execute_input(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

// ─── echo service — the reference fixture verbatim ─────────────────────────

type OpResult = Result<Value, RouterError>;

fn make_echo_service(
    clonable: bool,
    auditable: bool,
    audit_actors_capable: bool,
    check_exists_capable: bool,
    check_exists_result: bool,
) -> EntityService {
    EntityService {
        list: Some(Arc::new(|q: Value| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("list"));
                obj.insert("query", q);
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        get: Some(Arc::new(|uuid: String| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("get"));
                obj.insert("uuid", Value::string(uuid));
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        create: Some(Arc::new(|entity: Value| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("create"));
                obj.insert("entity", entity);
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        update: Some(Arc::new(|(uuid, entity): (String, Value)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("update"));
                obj.insert("uuid", Value::string(uuid));
                obj.insert("entity", entity);
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        delete: Some(Arc::new(|(uuid, version, reasons): (String, i64, Option<Value>)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("delete"));
                obj.insert("uuid", Value::string(uuid));
                obj.insert("version", Value::Number(version as f64));
                // the reference fixture _drop_none: a reasons-absent probe
                // omits the key entirely, never serves null.
                if let Some(r) = reasons {
                    obj.insert("reasons", r);
                }
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        restore: Some(Arc::new(|(uuid, version, reasons): (String, i64, Option<Value>)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("restore"));
                obj.insert("uuid", Value::string(uuid));
                obj.insert("version", Value::Number(version as f64));
                if let Some(r) = reasons {
                    obj.insert("reasons", r);
                }
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        purge: Some(Arc::new(|(uuid, version): (String, i64)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("purge"));
                obj.insert("uuid", Value::string(uuid));
                obj.insert("version", Value::Number(version as f64));
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        bulk_delete: Some(Arc::new(|(items, reasons): (Value, Option<Value>)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("bulk_delete"));
                obj.insert("items", items);
                if let Some(r) = reasons {
                    obj.insert("reasons", r);
                }
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        bulk_restore: Some(Arc::new(|(items, reasons): (Value, Option<Value>)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("bulk_restore"));
                obj.insert("items", items);
                if let Some(r) = reasons {
                    obj.insert("reasons", r);
                }
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        bulk_update: Some(Arc::new(|items: Value| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("bulk_update"));
                obj.insert("items", items);
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        duplicate: Some(Arc::new(|uuids: Value| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("duplicate"));
                obj.insert("uuids", uuids);
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        audit: Some(Arc::new(|(uuid, page, limit): (String, i64, i64)| {
            Box::pin(async move {
                let mut obj = OrderedObject::new();
                obj.insert("echo", Value::string("audit"));
                obj.insert("uuid", Value::string(uuid));
                obj.insert("page", Value::Number(page as f64));
                obj.insert("limit", Value::Number(limit as f64));
                Ok(Value::Object(obj))
            }) as BoxFuture<'static, OpResult>
        })),
        audit_actors: if audit_actors_capable {
            Some(Arc::new(|q: Value| {
                Box::pin(async move {
                    let mut obj = OrderedObject::new();
                    obj.insert("echo", Value::string("audit_actors"));
                    obj.insert("query", q);
                    Ok(Value::Object(obj))
                }) as BoxFuture<'static, OpResult>
            }))
        } else {
            None
        },
        check_exists: if check_exists_capable {
            Some(Arc::new(move |_filters: Value| {
                Box::pin(async move { Ok(Value::Bool(check_exists_result)) })
                    as BoxFuture<'static, OpResult>
            }))
        } else {
            None
        },
        clonable,
        auditable,
        ..Default::default()
    }
}

// ─── fixture config ─────────────────────────────────────────────────────────

fn fixture_auth_config() -> Value {
    Value::object([
        ("mode".to_string(), Value::string("GATEWAY")),
        (
            "gateway".to_string(),
            Value::object([("headers".to_string(), Value::Object(OrderedObject::new()))]),
        ),
    ])
}

fn fixture_admin() -> Value {
    Value::object([
        ("id".to_string(), Value::string("u-admin-1")),
        ("idp_code".to_string(), Value::string("loc")),
        ("email".to_string(), Value::string("admin@example.com")),
        ("name".to_string(), Value::string("Fixture Admin")),
        (
            "roles".to_string(),
            Value::Array(vec![Value::string("admin")]),
        ),
        ("permissions".to_string(), Value::Array(vec![])),
        ("is_admin".to_string(), Value::Bool(true)),
        ("is_system".to_string(), Value::Bool(false)),
        ("idp_org".to_string(), Value::string("org-1")),
        ("idp_username".to_string(), Value::string("fixture.admin")),
    ])
}

async fn ensure_auth_config() -> Result<(), String> {
    static READY: OnceLock<Result<(), String>> = OnceLock::new();
    match READY.get_or_init(|| {
        primebrick_sdk::auth_gateway::init_auth_config(Arc::new(|| {
            Box::pin(async move { fixture_auth_config() })
                as BoxFuture<'static, Value>
        }));
        Ok(())
    }) {
        Ok(()) => primebrick_sdk::auth_gateway::load_auth_config()
            .await
            .map(|_| ())
            .map_err(|e| format!("auth config load failed: {e}")),
        Err(e) => Err(e.clone()),
    }
}

fn build_handler(input: &Value) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let svc_input = obj_get(input, "service").cloned().unwrap_or(Value::object([]));
    let clonable = matches!(obj_get(&svc_input, "clonable"), Some(Value::Bool(true)));
    let auditable = matches!(obj_get(&svc_input, "auditable"), Some(Value::Bool(true)));
    let audit_actors_capable = matches!(obj_get(&svc_input, "audit_actors"), Some(Value::Bool(true)));
    let check_exists_capable = matches!(obj_get(&svc_input, "check_exists"), Some(Value::Bool(true)));
    let check_exists_result = matches!(obj_get(&svc_input, "check_exists_result"), Some(Value::Bool(true)));
    let service = make_echo_service(
        clonable,
        auditable,
        audit_actors_capable,
        check_exists_capable,
        check_exists_result,
    );

    // permissions — the fixture base map, input overrides on top. A json
    // false means explicitly disabled (never a route); arrays declare.
    let mut permissions: Vec<(String, Option<Vec<String>>)> = Vec::new();
    for (action, perm) in [
        ("meta", "fixture_entity.meta"),
        ("list", "fixture_entity.list"),
        ("get", "fixture_entity.get"),
        ("create", "fixture_entity.create"),
        ("update", "fixture_entity.update"),
        ("delete", "fixture_entity.delete"),
        ("restore", "fixture_entity.restore"),
        ("purge", "fixture_entity.purge"),
        ("audit", "fixture_entity.audit"),
    ] {
        permissions.push((action.to_string(), Some(vec![perm.to_string()])));
    }
    if let Some(overrides) = obj_get(input, "permissions").and_then(Value::as_object) {
        for (key, value) in overrides.iter() {
            let entry = match value {
                Value::Bool(false) => None,
                Value::Array(items) => Some(
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect(),
                ),
                _ => continue,
            };
            if let Some(slot) = permissions.iter_mut().find(|(a, _)| a == key) {
                slot.1 = entry;
            } else {
                permissions.push((key.to_string(), entry));
            }
        }
    }

    let meta = obj_get(input, "meta").cloned().unwrap_or(Value::Null);
    let cfg = RouterConfig {
        entity_name: "fixture_entity".to_string(),
        service_auditable: auditable,
        service_clonable: clonable,
        permissions,
        duplicate_disabled: false,
        meta,
        custom_ops: vec![],
        dict_facet: None,
        relation_facet: None,
        export: None,
    };
    make_entity_router(&cfg, service, EntitySchemas::default()).map_err(|e| e.message)
}

// ─── probe — standard client over the real wire ─────────────────────────────

fn fire_probe(port: u16, probe: &Value, identity: &Value) -> Result<Value, String> {
    let method = obj_get(probe, "method")
        .and_then(Value::as_str)
        .unwrap_or("GET")
        .to_string();
    let path = obj_get(probe, "path")
        .and_then(Value::as_str)
        .unwrap_or("/")
        .to_string();
    let body_text = match obj_get(probe, "body") {
        Some(b) if !b.is_null() => Some(primebrick_core::ext_json_stringify(b, None)),
        _ => None,
    };

    let mut request = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\n");
    if let Some(obj) = identity.as_object() {
        for (k, v) in obj.iter() {
            if let Some(s) = v.as_str() {
                request.push_str(&format!("{k}: {s}\r\n"));
            }
        }
    }
    if let Some(body) = &body_text {
        request.push_str(&format!("content-length: {}\r\n", body.len()));
    } else {
        request.push_str("content-length: 0\r\n");
    }
    request.push('\r');
    request.push('\n');
    if let Some(body) = &body_text {
        request.push_str(body);
    }

    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port))
        .map_err(|e| format!("probe connect failed: {e}"))?;
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .ok();
    stream
        .write_all(request.as_bytes())
        .map_err(|e| format!("probe write failed: {e}"))?;

    // read head, then exactly content-length bytes — standard client behavior.
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut head_end = None;
    while head_end.is_none() {
        let n = stream
            .read(&mut chunk)
            .map_err(|e| format!("probe read failed: {e}"))?;
        if n == 0 {
            return Err("connection closed before response head".to_string());
        }
        buf.extend_from_slice(&chunk[..n]);
        head_end = find_subslice(&buf, b"\r\n\r\n");
    }
    let split = head_end.expect("head end");
    let head = String::from_utf8_lossy(&buf[..split]).to_string();
    let mut body_bytes: Vec<u8> = buf[split + 4..].to_vec();
    let content_length: usize = head
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-length") {
                value.trim().parse().ok()
            } else {
                None
            }
        })
        .unwrap_or(0);
    while body_bytes.len() < content_length {
        let n = stream
            .read(&mut chunk)
            .map_err(|e| format!("probe body read failed: {e}"))?;
        if n == 0 {
            break;
        }
        body_bytes.extend_from_slice(&chunk[..n]);
    }
    body_bytes.truncate(content_length);

    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or("no status in response")?;
    let body_str = String::from_utf8_lossy(&body_bytes).to_string();
    let body_value = ext_json_parse(&body_str).unwrap_or_else(|_| Value::string(body_str.clone()));
    let mut out = OrderedObject::new();
    out.insert("status", Value::Number(status as f64));
    out.insert("body", body_value);
    Ok(Value::Object(out))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

// ─── scenario execution ─────────────────────────────────────────────────────

async fn execute_input(input: &Value) -> Result<Value, String> {
    let op_kind = obj_get(input, "op_kind")
        .and_then(Value::as_str)
        .unwrap_or("");

    if op_kind == "construct" {
        let outcome = match build_handler(input) {
            Ok(_) => Value::object([("kind".to_string(), Value::string("constructed"))]),
            Err(message) => Value::object([
                ("kind".to_string(), Value::string("construction-error")),
                ("error_name".to_string(), Value::string("Error")),
                ("message".to_string(), Value::string(message)),
            ]),
        };
        return Ok(Value::object([
            ("k".to_string(), Value::string("entity-extended-ops-outcome")),
            ("v".to_string(), outcome),
        ]));
    }

    ensure_auth_config().await?;
    let identity = serialize_auth_user_to_headers(&fixture_admin(), &fixture_auth_config());
    let route_handler = build_handler(input)?;
    let config = ServerConfig {
        service_name: "fixture-service".to_string(),
        service_version: "0.0.0-fixture".to_string(),
        service_url: Some("http://fixture-service.local".to_string()),
        health_check: None,
        route_handler: Some(route_handler),
        identity_exempt_paths: vec![],
        internal_provenance: "off".to_string(),
    };
    let server = create_http_server(0, config)
        .await
        .map_err(|e| format!("boot failed: {e}"))?;

    let result = async {
        let mut responses = Vec::new();
        if let Some(probes) = obj_get(input, "probes").and_then(Value::as_array) {
            for probe in probes {
                let p = probe.clone();
                let id = identity.clone();
                let port = server.port;
                let response = tokio::task::spawn_blocking(move || fire_probe(port, &p, &id))
                    .await
                    .map_err(|e| format!("probe join failed: {e}"))??;
                responses.push(response);
            }
        }
        Ok::<Value, String>(Value::object([
            ("kind".to_string(), Value::string("returned")),
            ("responses".to_string(), Value::Array(responses)),
        ]))
    }
    .await;

    server.close().await;
    result.map(|outcome| {
        Value::object([
            ("k".to_string(), Value::string("entity-extended-ops-outcome")),
            ("v".to_string(), outcome),
        ])
    })
}
