//! route-apikey-auth conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust rpc router api_key
//! chain on the REAL Rust http server. The key table mirrors the reference
//! fixture verbatim, the port is fixture-injected through the real
//! ApiKeyPort shape. Never masks, never judges.

use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::api_key::hash_api_key;
use primebrick_sdk::http_server::{ServerConfig, create_http_server};
use primebrick_sdk::rpc_router::{
    RpcContext, RpcRoute, RouterDeps, RouterError, make_rpc_router_with_deps,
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
        "route-apikey-auth-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn key_record(name: &str, permissions: Vec<&str>, is_system: bool, is_active: bool, expires_at: Option<f64>) -> Value {
    let mut rec = OrderedObject::new();
    rec.insert("uuid", Value::string(format!("uuid-{name}")));
    rec.insert("name", Value::string(name));
    rec.insert(
        "permissions",
        Value::Array(permissions.iter().map(|p| Value::string(*p)).collect()),
    );
    rec.insert("is_system", Value::Bool(is_system));
    rec.insert("is_active", Value::Bool(is_active));
    rec.insert(
        "expires_at",
        expires_at.map(Value::Number).unwrap_or(Value::Null),
    );
    Value::Object(rec)
}

fn fixture_api_key_port() -> primebrick_sdk::api_key::ApiKeyPort {
    // The fixture key table — plaintexts never leave this fixture; lookup is
    // by sha256 hex exactly like the reference.
    let table: Vec<(&str, Value)> = vec![
        ("pbk_fixture_valid", key_record("fixture-valid", vec!["customer.read"], false, true, None)),
        ("pbk_fixture_inactive", key_record("fixture-inactive", vec!["customer.read"], false, false, None)),
        ("pbk_fixture_expired", key_record("fixture-expired", vec!["customer.read"], false, true, Some(1577836800.0))),
        ("pbk_fixture_system", key_record("fixture-system", vec![], true, true, None)),
        ("pbk_fixture_noperm", key_record("fixture-noperm", vec![], false, true, None)),
    ];
    let mut by_hash = std::collections::HashMap::new();
    for (plaintext, rec) in table {
        by_hash.insert(hash_api_key(plaintext), rec);
    }
    Arc::new(move |hash: String| {
        let found = by_hash.get(&hash).cloned().unwrap_or(Value::Null);
        Box::pin(async move { found }) as BoxFuture<'static, Value>
    })
}

fn project_user(user: &Value) -> Value {
    let get = |k: &str| obj_get(user, k).cloned().unwrap_or(Value::Null);
    let mut out = OrderedObject::new();
    out.insert("id", get("id"));
    out.insert("idp_code", get("idp_code"));
    out.insert("email", get("email"));
    out.insert("name", get("name"));
    out.insert("roles", get("roles"));
    out.insert("permissions", get("permissions"));
    out.insert(
        "isAdmin",
        Value::Bool(get("is_admin").as_bool().unwrap_or(false)),
    );
    out.insert(
        "isSystem",
        Value::Bool(get("is_system").as_bool().unwrap_or(false)),
    );
    out.insert("idp_org", get("idp_org"));
    out.insert("idp_username", get("idp_username"));
    Value::Object(out)
}

type HandlerResult = Result<Value, RouterError>;
type HandlerFuture = BoxFuture<'static, HandlerResult>;

fn handler_fn(
    f: impl Fn(RpcContext) -> HandlerResult + Send + Sync + 'static,
) -> primebrick_sdk::rpc_router::RpcHandlerFn {
    Arc::new(move |ctx| {
        let result = f(ctx);
        Box::pin(async move { result }) as HandlerFuture
    })
}

fn build_router(port_mode: &str) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let echo = handler_fn(|ctx| {
        let mut out = OrderedObject::new();
        out.insert(
            "user",
            ctx.user.as_ref().map(project_user).unwrap_or(Value::Null),
        );
        Ok(Value::Object(out))
    });

    let route = RpcRoute::new("GET", "/api/v1/s2s/data", echo)
        .and_then(|r| r.auth("api_key"))
        .map_err(|e| e.message)?
        .permissions(vec!["customer.read".to_string()]);

    // port_mode "null": the deps key EXISTS (construction passes) but its
    // runtime resolution yields nothing — the reference callable-returning-
    // None shape, producing the runtime 500, never a construction error.
    let deps = RouterDeps {
        api_key_port: if port_mode == "null" {
            Some(None)
        } else {
            Some(Some(fixture_api_key_port()))
        },
        mfa_consume: None,
        ..Default::default()
    };
    make_rpc_router_with_deps(vec![route], Some(deps)).map_err(|e| e.message)
}

async fn fire_request(
    port: u16,
    method: &str,
    path: &str,
    headers: &[(String, String)],
) -> Result<(u16, Option<String>, Vec<u8>), String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(|e| format!("connect: {e}"))?;
    let mut request = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str("\r\n");
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|e| format!("write: {e}"))?;
    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .await
        .map_err(|e| format!("read: {e}"))?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let mut parts = text.splitn(2, "\r\n\r\n");
    let head = parts.next().unwrap_or("");
    let body_text = parts.next().unwrap_or("").as_bytes().to_vec();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or("no status in response")?;
    let mut content_type = None;
    for line in head.lines() {
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("content-type") {
                content_type = Some(value.trim().to_string());
            }
        }
    }
    Ok((status, content_type, body_text))
}

fn body_value(raw: &[u8]) -> Value {
    let text = String::from_utf8_lossy(raw).to_string();
    if text.is_empty() {
        return Value::string("");
    }
    primebrick_core::ext_json_parse(&text).unwrap_or(Value::string(text))
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let port_mode = obj_get(input, "port_mode")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let route_handler = build_router(&port_mode)?;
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
    let port = server.port;

    let result = async {
        let mut headers: Vec<(String, String)> = Vec::new();
        if let Some(auth) = obj_get(input, "authorization").and_then(|v| v.as_str()) {
            headers.push(("authorization".to_string(), auth.to_string()));
        }
        let probe = obj_get(input, "probe").ok_or("missing probe")?;
        let method = obj_get(probe, "method").and_then(|v| v.as_str()).unwrap_or("GET");
        let path = obj_get(probe, "path").and_then(|v| v.as_str()).unwrap_or("/");
        let (status, content_type, body) = fire_request(port, method, path, &headers).await?;

        let mut out = OrderedObject::new();
        out.insert("kind", Value::string("returned"));
        out.insert("status", Value::Number(status as f64));
        out.insert(
            "content_type",
            content_type.map(Value::string).unwrap_or(Value::Null),
        );
        out.insert("body", body_value(&body));
        Ok(Value::object([
            ("k".to_string(), Value::string("route-apikey-auth-outcome")),
            ("v".to_string(), Value::Object(out)),
        ]))
    }
    .await;

    server.close().await;
    result
}
