//! http-server-boot conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust http server: each
//! scenario boots the actual create_http_server on an OS-assigned loopback
//! port, fires a real HTTP request and captures status/content-type/
//! parsed-body on the wire — never masks, never judges.

use std::sync::{Arc, OnceLock};

use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::http_server::{
    HealthCheck, HttpResponse, PipelineError, ServerConfig, create_http_server,
};

const FIXTURE_SERVICE_URL: &str = "http://fixture-service.local";
const FIXTURE_SERVICE_NAME: &str = "fixture-service";
const FIXTURE_SERVICE_VERSION: &str = "0.0.0-fixture";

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
        "http-server-boot-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn str_of<'a>(v: Option<&'a Value>) -> &'a str {
    v.and_then(|v| v.as_str()).unwrap_or("")
}

fn check_fn_ok() -> primebrick_sdk::http_server::CheckFn {
    Arc::new(|| {
        let f: futures_util::future::BoxFuture<'static, Result<Value, String>> =
            Box::pin(async { Ok(Value::object([("ok".to_string(), Value::Bool(true))])) });
        f
    })
}

fn check_fn_failing() -> primebrick_sdk::http_server::CheckFn {
    Arc::new(|| {
        let f: futures_util::future::BoxFuture<'static, Result<Value, String>> =
            Box::pin(async { Err("NATS connection is not alive".to_string()) });
        f
    })
}

fn build_health_check(variant: &str) -> Option<HealthCheck> {
    match variant {
        "none" => None,
        "ok" => Some(HealthCheck {
            db_ping: Arc::new(|| Box::pin(async { true })),
            custom_checks: vec![("nats".to_string(), check_fn_ok())],
        }),
        _ => Some(HealthCheck {
            db_ping: Arc::new(|| Box::pin(async { true })),
            custom_checks: vec![("nats".to_string(), check_fn_failing())],
        }),
    }
}

fn build_route_handler(
    variant: &str,
) -> Option<primebrick_sdk::http_server::RouteHandler> {
    match variant {
        "none" => None,
        "echo" => Some(Arc::new(|_req, mut res| {
            let f: futures_util::future::BoxFuture<'static, Result<(HttpResponse, bool), PipelineError>> =
                Box::pin(async move {
                    res.write_head(200, &[("content-type", "application/json")]);
                    res.end(b"{\"reached\":\"echo-handler\"}");
                    Ok((res, true))
                });
            f
        })),
        "crash" => Some(Arc::new(|_req, _res| {
            let f: futures_util::future::BoxFuture<'static, Result<(HttpResponse, bool), PipelineError>> =
                Box::pin(async move { Err(PipelineError::generic("fixture handler crash")) });
            f
        })),
        "auth-crash" => Some(Arc::new(|_req, _res| {
            let f: futures_util::future::BoxFuture<'static, Result<(HttpResponse, bool), PipelineError>> =
                Box::pin(async move {
                    Err(PipelineError {
                        type_name: "AuthError".to_string(),
                        message: "fixture forbidden action".to_string(),
                        internal_code: Some("RBAC_PERMISSION_DENIED".to_string()),
                        status: Some(403),
                    })
                });
            f
        })),
        other => panic!("unknown route handler variant {other}"),
    }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Fire a real HTTP request over a real TCP connection — raw HTTP/1.1, zero
/// client library: the wire capture is the measurement.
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
    let body = parts.next().unwrap_or("").as_bytes().to_vec();
    let mut lines = head.lines();
    let status_line = lines.next().unwrap_or("");
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut content_type = None;
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-type") {
                content_type = Some(value.trim().to_string());
            }
        }
    }
    Ok((status, content_type, body))
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let server_cfg = obj_get(input, "server").cloned().unwrap_or(Value::Null);
    let health_raw = str_of(obj_get(&server_cfg, "health"));
    let health_variant = if health_raw.is_empty() { "none" } else { health_raw };
    let handler_variant = str_of(obj_get(&server_cfg, "route_handler"));
    let provenance = str_of(obj_get(&server_cfg, "provenance"));
    let exempt_paths: Vec<String> = match obj_get(&server_cfg, "exempt_paths") {
        Some(Value::Array(items)) => items.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        _ => Vec::new(),
    };

    let server = create_http_server(
        0,
        ServerConfig {
            service_name: FIXTURE_SERVICE_NAME.to_string(),
            service_version: FIXTURE_SERVICE_VERSION.to_string(),
            service_url: Some(FIXTURE_SERVICE_URL.to_string()),
            health_check: build_health_check(health_variant),
            route_handler: build_route_handler(if handler_variant.is_empty() { "none" } else { handler_variant }),
            identity_exempt_paths: exempt_paths,
            internal_provenance: if provenance.is_empty() { "off" } else { provenance }.to_string(),
        },
    )
    .await?;

    let result = async {
        let req = obj_get(input, "request").cloned().unwrap_or(Value::Null);
        let method = str_of(obj_get(&req, "method")).to_string();
        let path = str_of(obj_get(&req, "path")).to_string();
        let headers: Vec<(String, String)> = match obj_get(&req, "headers") {
            Some(Value::Object(o)) => o
                .iter()
                .filter_map(|(k, v)| v.as_str().map(|st| (k.to_string(), st.to_string())))
                .collect(),
            _ => Vec::new(),
        };
        let (status, content_type, body_bytes) = fire_request(server.port, &method, &path, &headers).await?;
        let text = String::from_utf8_lossy(&body_bytes).to_string();
        let body = primebrick_core::ext_json_parse(&text).unwrap_or(Value::string(text));
        let mut outcome = OrderedObject::new();
        outcome.insert("kind", Value::string("returned"));
        outcome.insert("status", Value::Number(status as f64));
        outcome.insert(
            "content_type",
            content_type.map(Value::string).unwrap_or(Value::Null),
        );
        outcome.insert("body", body);
        Ok::<Value, String>(Value::object([
            ("k".to_string(), Value::string("http-server-boot-outcome")),
            ("v".to_string(), Value::Object(outcome)),
        ]))
    }
    .await;

    server.close().await;
    result
}
