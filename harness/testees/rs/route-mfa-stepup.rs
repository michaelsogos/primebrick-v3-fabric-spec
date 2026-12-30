//! route-mfa-stepup conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust rpc router mfa chain
//! on the REAL Rust http server. The consume port is fixture-injected with
//! the four scripted outcomes; identity headers produced by the REAL W15
//! serializer. Never masks, never judges.

use std::sync::{Arc, Mutex, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::auth_gateway::{
    init_auth_config, load_auth_config, serialize_auth_user_to_headers,
};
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
        "route-mfa-stepup-run" => {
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
    let mut gateway = OrderedObject::new();
    gateway.insert("headers", Value::Object(OrderedObject::new()));
    let mut cfg = OrderedObject::new();
    cfg.insert("mode", Value::string("GATEWAY"));
    cfg.insert("gateway", Value::Object(gateway));
    Value::Object(cfg)
}

fn fixture_port(port_val: Arc<Mutex<Value>>) -> primebrick_sdk::auth_gateway::AuthConfigPort {
    Arc::new(move || {
        let port_val = port_val.clone();
        Box::pin(async move { port_val.lock().expect("fixture port lock").clone() })
            as futures_util::future::BoxFuture<'static, Value>
    })
}

async fn ensure_auth_config() -> Result<(), String> {
    static READY: OnceLock<bool> = OnceLock::new();
    if READY.get().is_some() {
        return Ok(());
    }
    init_auth_config(fixture_port(Arc::new(Mutex::new(fixture_auth_config()))));
    load_auth_config().await.map_err(|e| format!("load failed: {e}"))?;
    let _ = READY.set(true);
    Ok(())
}

fn fixture_user(identity: &Value) -> Value {
    let permissions = obj_get(identity, "permissions")
        .and_then(|v| v.as_array())
        .map(|slice| slice.to_vec())
        .unwrap_or_default();
    let mut user = OrderedObject::new();
    user.insert("id", Value::string("u-fixture-1"));
    user.insert("idp_code", Value::string("loc"));
    user.insert("email", Value::string("fixture@example.com"));
    user.insert("name", Value::string("Fixture User"));
    user.insert("roles", Value::Array(vec![Value::string("user")]));
    user.insert("permissions", Value::Array(permissions));
    user.insert(
        "is_admin",
        Value::Bool(
            obj_get(identity, "isAdmin")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        ),
    );
    user.insert(
        "is_system",
        Value::Bool(
            obj_get(identity, "isSystem")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        ),
    );
    user.insert("idp_org", Value::string("org-1"));
    user.insert("idp_username", Value::string("fixture.user"));
    Value::Object(user)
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
    // presence-conditional, positionally exact — mirror of the reference
    // fixture projectUser (tools/auth-gateway-identity-fixture.ts:57-62):
    // the keys insert only when present in the source user object;
    // deserialize always carries them (null/[]), deepEqual is positional.
    if let Some(v) = obj_get(user, "org_uuid") {
        out.insert("org_uuid", v.clone());
    }
    if let Some(v) = obj_get(user, "team_uuids") {
        out.insert("team_uuids", v.clone());
    }
    out.insert("idp_username", get("idp_username"));
    Value::Object(out)
}

fn fixture_consume(outcome: &Value) -> primebrick_sdk::mfa_step_up::MfaConsumeFn {
    let kind = obj_get(outcome, "kind")
        .and_then(|v| v.as_str())
        .unwrap_or("ok-self")
        .to_string();
    let code = obj_get(outcome, "code")
        .and_then(|v| v.as_str())
        .unwrap_or("MFA_TOKEN_EXPIRED")
        .to_string();
    Arc::new(move |_token, _action, _resource| {
        let kind = kind.clone();
        let code = code.clone();
        Box::pin(async move {
            match kind.as_str() {
                "ok-self" => Ok(Value::object([
                    ("ok".to_string(), Value::Bool(true)),
                    ("user_uuid".to_string(), Value::string("u-fixture-1")),
                ])),
                "ok-other" => Ok(Value::object([
                    ("ok".to_string(), Value::Bool(true)),
                    ("user_uuid".to_string(), Value::string("u-someone-else")),
                ])),
                "reject" => Ok(Value::object([
                    ("ok".to_string(), Value::Bool(false)),
                    ("code".to_string(), Value::string(code)),
                ])),
                _ => Err("connection refused".to_string()),
            }
        })
            as BoxFuture<'static, Result<Value, String>>
    })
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

fn mfa_spec(action: &str, target: &str) -> Value {
    Value::object([
        ("action".to_string(), Value::string(action)),
        ("target_resource".to_string(), Value::string(target)),
    ])
}

fn build_router(outcome: &Value) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let echo = handler_fn(|ctx| {
        let mut out = OrderedObject::new();
        out.insert(
            "user",
            ctx.user.as_ref().map(project_user).unwrap_or(Value::Null),
        );
        Ok(Value::Object(out))
    });

    let routes = vec![
        RpcRoute::new("DELETE", "/api/v1/ai/foo/:uuid", echo.clone())
            .and_then(|r| r.auth("user"))
            .map_err(|e| e.message)?
            .permissions(vec!["ai.foo.delete.single".to_string()])
            .mfa(mfa_spec("delete", "ai_foo")),
        RpcRoute::new("PUT", "/api/v1/ai/bar/:uuid", echo)
            .and_then(|r| r.auth("user"))
            .map_err(|e| e.message)?
            .permissions(vec!["ai.bar.update.single".to_string()])
            .mfa(mfa_spec("update", "ai_bar")),
    ];
    let deps = RouterDeps {
        api_key_port: None,
        mfa_consume: Some(fixture_consume(outcome)),
        ..Default::default()
    };
    make_rpc_router_with_deps(routes, Some(deps)).map_err(|e| e.message)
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
    ensure_auth_config().await?;
    let outcome = obj_get(input, "consume_outcome").cloned().unwrap_or(Value::Null);
    let route_handler = build_router(&outcome)?;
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
        let identity = obj_get(input, "identity").cloned().unwrap_or(Value::Null);
        let present = obj_get(&identity, "present")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if present {
            let user = fixture_user(&identity);
            let cfg = fixture_auth_config();
            let serialized = serialize_auth_user_to_headers(&user, &cfg);
            if let Value::Object(map) = serialized {
                for (k, v) in map.iter() {
                    if let Some(s) = v.as_str() {
                        headers.push((k.to_string(), s.to_string()));
                    }
                }
            }
        }
        if let Some(token) = obj_get(input, "token").and_then(|v| v.as_str()) {
            headers.push((
                "x-mfa-action-authorization".to_string(),
                token.to_string(),
            ));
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
            ("k".to_string(), Value::string("route-mfa-stepup-outcome")),
            ("v".to_string(), Value::Object(out)),
        ]))
    }
    .await;

    server.close().await;
    result
}
