//! route-traffic-enforcement conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust rpc router traffic
//! chain on the REAL Rust http server. Same scenario-execution semantics as
//! the reference fixture: verdict behavior and extractors are declared by the
//! input as data and materialized here; multi-probe cases observe the success
//! reward end-to-end. Never masks, never judges.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value, ext_json_parse};
use primebrick_sdk::http_server::{ServerConfig, create_http_server};
use primebrick_sdk::rpc_router::{
    RpcContext, RpcRoute, RouterDeps, RouterError, TrafficPort, TrafficPortFn, UserKeyExtractorFn,
    make_rpc_router_with_deps,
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
        "route-traffic-enforcement-run" => {
            let rt = runtime()?;
            rt.block_on(execute_input(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn make_extractor(decl: &Value) -> Option<UserKeyExtractorFn> {
    let kind = obj_get(decl, "kind").and_then(|v| v.as_str())?;
    match kind {
        "throw" => Some(Arc::new(|_input: &Value| Err("extractor boom".to_string()))),
        "body-field" => {
            let field = obj_get(decl, "field")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            Some(Arc::new(move |input: &Value| {
                let value = obj_get(input, "body")
                    .and_then(|b| b.as_object())
                    .and_then(|o| o.get(field.as_str()))
                    .and_then(|v| v.as_str());
                Ok(value.map(|s| s.to_string()))
            }))
        }
        _ => panic!("unknown extractor kind {kind}"),
    }
}

struct PortSpec {
    mode: String,
    retry_after_sec: i64,
    deny_if: Option<Value>,
}

fn make_fixture_port(spec: &PortSpec) -> TrafficPort {
    let rewarded: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let consumed: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let mode = spec.mode.clone();
    let retry_after = spec.retry_after_sec;
    let deny_if = spec.deny_if.clone();

    let mode_c = mode.clone();
    let deny_c = deny_if.clone();
    let consumed_c = consumed.clone();
    let rewarded_c = rewarded.clone();
    let consume: TrafficPortFn = Arc::new(move |input: Value| {
        let mode = mode_c.clone();
        let deny_if = deny_c.clone();
        let consumed = consumed_c.clone();
        let rewarded = rewarded_c.clone();
        Box::pin(async move {
            let user_key = obj_get(&input, "user_key")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let ip_key = obj_get(&input, "ip_key")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            match mode.as_str() {
                "throw" => Err("redis connection refused".to_string()),
                "allow" => Ok(Value::object([("allowed".to_string(), Value::Bool(true))])),
                "deny" => Ok(Value::object([
                    ("allowed".to_string(), Value::Bool(false)),
                    (
                        "retry_after_sec".to_string(),
                        Value::Number(retry_after as f64),
                    ),
                ])),
                "reward-automaton" => {
                    if let Some(key) = &user_key {
                        let deny = consumed.lock().expect("consumed lock").contains(key)
                            && !rewarded.lock().expect("rewarded lock").contains(key);
                        if deny {
                            return Ok(Value::object([
                                ("allowed".to_string(), Value::Bool(false)),
                                ("retry_after_sec".to_string(), Value::Number(42.0)),
                            ]));
                        }
                        consumed.lock().expect("consumed lock").insert(key.clone());
                    }
                    Ok(Value::object([("allowed".to_string(), Value::Bool(true))]))
                }
                _ => {
                    // match mode — declarative deny conditions, mirroring the
                    // reference fixture exactly.
                    let mut hit = false;
                    if let Some(d) = deny_if.as_ref().and_then(|v| v.as_object()) {
                        if let Some(equals) = d.get("user_key_equals").and_then(|v| v.as_str()) {
                            hit = user_key.as_deref() == Some(equals);
                        }
                        if matches!(d.get("user_key_null"), Some(Value::Bool(true))) {
                            hit = user_key.is_none();
                        }
                        if let Some(equals) = d.get("ip_key_equals").and_then(|v| v.as_str()) {
                            hit = ip_key.as_deref() == Some(equals);
                        }
                        if matches!(d.get("ip_key_has_colon"), Some(Value::Bool(true))) {
                            hit = ip_key.map(|k| k.contains(':')).unwrap_or(false);
                        }
                    }
                    if hit {
                        Ok(Value::object([
                            ("allowed".to_string(), Value::Bool(false)),
                            (
                                "retry_after_sec".to_string(),
                                Value::Number(retry_after as f64),
                            ),
                        ]))
                    } else {
                        Ok(Value::object([("allowed".to_string(), Value::Bool(true))]))
                    }
                }
            }
        }) as BoxFuture<'static, Result<Value, String>>
    });

    let rewarded_r = rewarded.clone();
    let reward: TrafficPortFn = Arc::new(move |input: Value| {
        let rewarded = rewarded_r.clone();
        Box::pin(async move {
            if let Some(key) = obj_get(&input, "user_key").and_then(|v| v.as_str()) {
                if !key.is_empty() {
                    rewarded.lock().expect("rewarded lock").insert(key.to_string());
                }
            }
            Ok(Value::Null)
        }) as BoxFuture<'static, Result<Value, String>>
    });

    TrafficPort { consume, reward }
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

fn build_router(input: &Value) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let r = obj_get(input, "route").cloned().unwrap_or(Value::object([]));
    let method = obj_get(&r, "method")
        .and_then(|v| v.as_str())
        .unwrap_or("POST")
        .to_string();
    let auth = obj_get(&r, "auth")
        .and_then(|v| v.as_str())
        .unwrap_or("public")
        .to_string();
    let echo = matches!(obj_get(&r, "echo_body"), Some(Value::Bool(true)));

    let handler = handler_fn(move |ctx| {
        if echo {
            Ok(Value::object([("echoed".to_string(), ctx.body)]))
        } else {
            Ok(Value::object([("ok".to_string(), Value::Bool(true))]))
        }
    });

    let mut route = RpcRoute::new(&method, "/api/v1/login", handler)
        .and_then(|r| r.auth(&auth))
        .map_err(|e| e.message)?;
    if let Some(bf) = obj_get(&r, "body_format").and_then(|v| v.as_str()) {
        route.body_format = Some(bf.to_string());
    }
    if echo {
        route.body = Some(Arc::new(|raw: Value| Ok(raw)));
    }

    // traffic declaration — scalar markers as Value, the extractor in its
    // native closure slot (Value cannot carry callables).
    let mut traffic = OrderedObject::new();
    let mut has_traffic = false;
    if let Some(class) = obj_get(&r, "traffic_class").and_then(|v| v.as_str()) {
        traffic.insert("class", Value::string(class));
        has_traffic = true;
    }
    if matches!(obj_get(&r, "ip_only"), Some(Value::Bool(true))) {
        traffic.insert("ip_only", Value::Bool(true));
        has_traffic = true;
    }
    if matches!(obj_get(&r, "success_reward"), Some(Value::Bool(false))) {
        traffic.insert("success_reward", Value::Bool(false));
        has_traffic = true;
    }
    if let Some(reason) = obj_get(&r, "exempt_reason").and_then(|v| v.as_str()) {
        traffic.insert("exempt_reason", Value::string(reason));
        has_traffic = true;
    }
    if has_traffic {
        route.traffic = Some(Value::Object(traffic));
    }
    if let Some(extractor_decl) = obj_get(&r, "user_key_extractor") {
        if !matches!(extractor_decl, Value::Null) {
            route.traffic_user_key_extractor = make_extractor(extractor_decl);
        }
    }

    let port_input = obj_get(input, "port").cloned().unwrap_or(Value::object([]));
    let spec = PortSpec {
        mode: obj_get(&port_input, "mode")
            .and_then(|v| v.as_str())
            .unwrap_or("allow")
            .to_string(),
        retry_after_sec: obj_get(&port_input, "retry_after_sec")
            .and_then(|v| match v {
                Value::Number(n) => Some(*n as i64),
                _ => None,
            })
            .unwrap_or(42),
        deny_if: obj_get(&port_input, "deny_if").cloned(),
    };
    let deps = RouterDeps {
        traffic_port: Some(make_fixture_port(&spec)),
        ..Default::default()
    };
    make_rpc_router_with_deps(vec![route], Some(deps)).map_err(|e| e.message)
}

fn set_fixture_config(input: &Value) {
    let mut config = OrderedObject::new();
    config.insert("security_rate_limit_auth_public_user_points", Value::Number(5.0));
    config.insert(
        "security_rate_limit_auth_public_user_duration_sec",
        Value::Number(60.0),
    );
    config.insert(
        "security_rate_limit_auth_public_user_block_sec",
        Value::Number(60.0),
    );
    config.insert("security_rate_limit_auth_public_ip_points", Value::Number(20.0));
    config.insert("security_rate_limit_auth_public_ip_duration_sec", Value::Number(60.0));
    config.insert(
        "security_rate_limit_ip_escalation_steps_sec",
        Value::Array(vec![Value::Number(60.0)]),
    );
    config.insert("security_rate_limit_ip_escalation_reset_sec", Value::Number(3600.0));
    config.insert("security_rate_limit_behind_reverse_proxy", Value::Bool(false));
    config.insert("security_rate_limit_trusted_proxies", Value::string("127.0.0.1"));
    if let Some(overrides) = obj_get(input, "config") {
        if let Some(b) = obj_get(overrides, "behind_reverse_proxy") {
            config.insert("security_rate_limit_behind_reverse_proxy", b.clone());
        }
        if let Some(tp) = obj_get(overrides, "trusted_proxies") {
            config.insert("security_rate_limit_trusted_proxies", tp.clone());
        }
    }
    primebrick_sdk::shared_config::set_shared_config(&Value::Object(config));
}

/// Reference-probe semantics — a standard client: no connection header on
/// the request, exact content-length reads; method/body/headers from the
/// probe declaration.
async fn fire_probe(port: u16, probe: &Value) -> Result<Value, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let method = obj_get(probe, "method")
        .and_then(|v| v.as_str())
        .unwrap_or("GET");
    let path = obj_get(probe, "path")
        .and_then(|v| v.as_str())
        .unwrap_or("/");
    let body = obj_get(probe, "body").and_then(|v| v.as_str()).unwrap_or("");
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(|e| format!("connect: {e}"))?;
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\naccept-encoding: identity\r\n"
    );
    if let Some(headers) = obj_get(probe, "headers").and_then(|v| v.as_object()) {
        for (k, v) in headers.iter() {
            if let Some(s) = v.as_str() {
                request.push_str(&format!("{k}: {s}\r\n"));
            }
        }
    }
    if !body.is_empty() {
        request.push_str(&format!("content-length: {}\r\n", body.len()));
    }
    request.push('\r');
    request.push('\n');
    request.push_str(body);
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|e| format!("write: {e}"))?;

    let mut raw = Vec::new();
    let mut chunk = [0u8; 4096];
    let deadline = tokio::time::Instant::now() + tokio::time::Duration::from_secs(5);
    let head_end;
    let content_length;
    loop {
        if let Some(pos) = find_subslice(&raw, b"\r\n\r\n") {
            head_end = pos + 4;
            let head_text = String::from_utf8_lossy(&raw[..pos]).to_string();
            content_length = head_text
                .lines()
                .skip(1)
                .filter_map(|line| line.split_once(':'))
                .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
                .and_then(|(_, value)| value.trim().parse::<usize>().ok());
            break;
        }
        let read = tokio::time::timeout_at(deadline, stream.read(&mut chunk))
            .await
            .map_err(|_| "timeout waiting for response head".to_string())?
            .map_err(|e| format!("read: {e}"))?;
        if read == 0 {
            return Err("eof before response head".to_string());
        }
        raw.extend_from_slice(&chunk[..read]);
    }
    if let Some(length) = content_length {
        while raw.len() - head_end < length {
            let read = tokio::time::timeout_at(deadline, stream.read(&mut chunk))
                .await
                .map_err(|_| "timeout waiting for response body".to_string())?
                .map_err(|e| format!("read: {e}"))?;
            if read == 0 {
                break;
            }
            raw.extend_from_slice(&chunk[..read]);
        }
    } else {
        loop {
            match tokio::time::timeout_at(deadline, stream.read(&mut chunk)).await {
                Ok(Ok(0)) | Err(_) => break,
                Ok(Ok(read)) => raw.extend_from_slice(&chunk[..read]),
                Ok(Err(e)) => return Err(format!("read: {e}")),
            }
        }
    }

    let text = String::from_utf8_lossy(&raw).to_string();
    let mut parts = text.splitn(2, "\r\n\r\n");
    let head = parts.next().unwrap_or("");
    let body_text = parts.next().unwrap_or("").to_string();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or("no status in response")?;
    let mut headers = Vec::new();
    for line in head.lines().skip(1) {
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_lowercase(), value.trim().to_string()));
        }
    }

    // response projection — exactly the reference's two probed headers; the
    // body is json-parsed when possible, raw text otherwise.
    let mut out_headers = OrderedObject::new();
    for name in ["retry-after", "content-type"] {
        if let Some((_, v)) = headers.iter().find(|(n, _)| n == name) {
            out_headers.insert(name, Value::string(v));
        }
    }
    let body_value = ext_json_parse(&body_text).unwrap_or_else(|_| Value::string(body_text.clone()));
    let mut out = OrderedObject::new();
    out.insert("status", Value::Number(status as f64));
    out.insert("headers", Value::Object(out_headers));
    out.insert("body", body_value);
    Ok(Value::Object(out))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

async fn execute_input(input: &Value) -> Result<Value, String> {
    set_fixture_config(input);
    let op_kind = obj_get(input, "op_kind")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if op_kind == "construct" {
        let outcome = match build_router(input) {
            Ok(_) => Value::object([("kind".to_string(), Value::string("constructed"))]),
            Err(message) => Value::object([
                ("kind".to_string(), Value::string("construction-error")),
                ("error_name".to_string(), Value::string("Error")),
                ("message".to_string(), Value::string(message)),
            ]),
        };
        return Ok(Value::object([
            ("k".to_string(), Value::string("route-traffic-enforcement-outcome")),
            ("v".to_string(), outcome),
        ]));
    }

    let route_handler = build_router(input)?;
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
        if let Some(probes) = obj_get(input, "probes").and_then(|v| v.as_array()) {
            for probe in probes {
                responses.push(fire_probe(server.port, probe).await?);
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
            ("k".to_string(), Value::string("route-traffic-enforcement-outcome")),
            ("v".to_string(), outcome),
        ])
    })
}
