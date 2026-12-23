//! route-sse-stream conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust rpc router sse chain
//! on the REAL Rust http server. The script interpreter only translates the
//! probe ops into writer calls on the real lazy writer. Never masks, never
//! judges.

use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::http_server::{ServerConfig, create_http_server};
use primebrick_sdk::rpc_router::{RpcContext, RpcRoute, RouterError, make_rpc_router};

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
        "route-sse-stream-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

/// Materialize the tagged input description into real values — the bigint
/// tagged shape becomes a real arbitrary-precision integer, exactly the
/// reference testee semantics.
fn materialize(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(materialize).collect()),
        Value::Object(obj) => {
            let is_bigint_tag = obj_get(value, "k").and_then(|v| v.as_str()) == Some("bigint")
                && obj_get(value, "v").and_then(|v| v.as_str()).is_some();
            if is_bigint_tag {
                let digits = obj_get(value, "v").and_then(|v| v.as_str()).unwrap_or("0");
                return Value::BigInt(digits.parse().expect("bigint fixture digits"));
            }
            let mut out = OrderedObject::new();
            for (k, v) in obj.iter() {
                out.insert(k.clone(), materialize(v));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

type HandlerResult = Result<Value, RouterError>;
type HandlerFuture = BoxFuture<'static, HandlerResult>;

fn build_router(script: &[Value]) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let script: Vec<Value> = script.to_vec();
    let handler: primebrick_sdk::rpc_router::RpcHandlerFn = Arc::new(move |ctx: RpcContext| {
        let script = script.clone();
        Box::pin(async move {
            for action in &script {
                let op = obj_get(action, "op").and_then(|v| v.as_str()).unwrap_or("");
                match op {
                    "set-header" => {
                        let name = obj_get(action, "name").and_then(|v| v.as_str()).unwrap_or("");
                        let value = obj_get(action, "value").and_then(|v| v.as_str()).unwrap_or("");
                        ctx.res_headers
                            .lock()
                            .expect("res headers lock")
                            .push((name.to_string(), value.to_string()));
                    }
                    "send" => {
                        if let Some(sse) = &ctx.sse {
                            let event = obj_get(action, "event").cloned().unwrap_or(Value::Null);
                            let mut out = OrderedObject::new();
                            if let Some(id) = obj_get(&event, "id") {
                                if !matches!(id, Value::Null) {
                                    out.insert("id", id.clone());
                                }
                            }
                            if let Some(ev) = obj_get(&event, "event") {
                                if !matches!(ev, Value::Null) {
                                    out.insert("event", ev.clone());
                                }
                            }
                            out.insert(
                                "data",
                                materialize(obj_get(&event, "data").unwrap_or(&Value::Null)),
                            );
                            sse.send(&Value::Object(out));
                        }
                    }
                    "comment" => {
                        if let Some(sse) = &ctx.sse {
                            let text = obj_get(action, "text").and_then(|v| v.as_str()).unwrap_or("");
                            sse.comment(text);
                        }
                    }
                    "close" => {
                        if let Some(sse) = &ctx.sse {
                            sse.close();
                        }
                    }
                    _ => {}
                }
            }
            Ok(Value::Null)
        }) as HandlerFuture
    });

    let route = RpcRoute::new("GET", "/api/v1/stream/events", handler)
        .and_then(|r| r.auth("public"))
        .map_err(|e| e.message)?
        .streaming("sse")
        .map_err(|e| e.message)?;
    make_rpc_router(vec![route]).map_err(|e| e.message)
}

async fn fire_probe(port: u16, method: &str, path: &str) -> Result<(u16, Vec<(String, String)>, String), String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    // Reference-probe semantics (py http.client): no connection header on the
    // request — the server must decide keep-alive itself — and the body is
    // read exactly content-length bytes, never read-to-end (which would hang
    // on a kept-alive connection).
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(|e| format!("connect: {e}"))?;
    let request = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\naccept-encoding: identity\r\n\r\n");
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
    Ok((status, headers, body_text))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let script = obj_get(input, "script")
        .and_then(|v| v.as_array())
        .map(|slice| slice.to_vec())
        .unwrap_or_default();
    let route_handler = build_router(&script)?;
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
        let probe = obj_get(input, "probe").ok_or("missing probe")?;
        let method = obj_get(probe, "method").and_then(|v| v.as_str()).unwrap_or("GET");
        let path = obj_get(probe, "path").and_then(|v| v.as_str()).unwrap_or("/");
        let (status, raw_headers, body_text) = fire_probe(port, method, path).await?;

        // Header projection — the exact selected set of the reference probe.
        let wanted = [
            "content-type",
            "cache-control",
            "connection",
            "x-accel-buffering",
            "x-content-type-options",
            "x-conversation-uuid",
        ];
        let mut headers = OrderedObject::new();
        for name in wanted {
            if let Some((_, v)) = raw_headers.iter().find(|(n, _)| n == name) {
                headers.insert(name, Value::string(v));
            }
        }

        let mut out = OrderedObject::new();
        out.insert("kind", Value::string("returned"));
        out.insert("status", Value::Number(status as f64));
        out.insert("headers", Value::Object(headers));
        out.insert("body_text", Value::string(body_text));
        Ok(Value::object([
            ("k".to_string(), Value::string("route-sse-stream-outcome")),
            ("v".to_string(), Value::Object(out)),
        ]))
    }
    .await;

    server.close().await;
    result
}
