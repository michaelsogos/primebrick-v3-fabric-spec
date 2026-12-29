//! rpc-route-dispatch conformance adapter — protocol translation only, zero
//! reimplementation. Thin adapter over the REAL Rust rpc router mounted on
//! the REAL Rust http server: probe scenarios boot the server on an
//! OS-assigned loopback port and fire real HTTP; construction cases measure
//! fail-fast in-process. Never masks, never judges.

use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::http_server::{ServerConfig, create_http_server};
use primebrick_sdk::rpc_router::{
    RouterError, RpcContext, RpcRoute, ValidationIssue, ValidatorThrow, make_rpc_router,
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
        "rpc-route-dispatch-run" => {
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

fn outcome(entries: Vec<(&str, Value)>) -> Result<Value, String> {
    let mut obj = OrderedObject::new();
    obj.insert("kind", Value::string("returned"));
    for (k, v) in entries {
        obj.insert(k, v);
    }
    Ok(Value::object([
        ("k".to_string(), Value::string("rpc-route-dispatch-outcome")),
        ("v".to_string(), Value::Object(obj)),
    ]))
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

fn build_router() -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let probe_handler = handler_fn(|ctx| {
        let mut out = OrderedObject::new();
        out.insert("params", ctx.params_object());
        out.insert(
            "q",
            ctx.query.get("q").map(|s| Value::string(s)).unwrap_or(Value::Null),
        );
        Ok(Value::Object(out))
    });

    let object_handler = handler_fn(|_ctx| {
        let mut nested = OrderedObject::new();
        nested.insert("ok", Value::Bool(true));
        let mut out = OrderedObject::new();
        out.insert("answer", Value::Number(42.0));
        out.insert("nested", Value::Object(nested));
        out.insert(
            "list",
            Value::Array(vec![Value::string("a"), Value::string("b")]),
        );
        Ok(Value::Object(out))
    });

    let null_handler = handler_fn(|_ctx| Ok(Value::Null));

    let redirect_handler = handler_fn(|_ctx| {
        let mut out = OrderedObject::new();
        out.insert("_control", Value::string("redirect"));
        out.insert("url", Value::string("/api/v1/envelope/object"));
        Ok(Value::Object(out))
    });

    let response_handler = handler_fn(|_ctx| {
        let mut body = OrderedObject::new();
        body.insert("made", Value::Bool(true));
        let mut out = OrderedObject::new();
        out.insert("_control", Value::string("response"));
        out.insert("status", Value::Number(201.0));
        out.insert("body", Value::Object(body));
        Ok(Value::Object(out))
    });

    let never_reached = handler_fn(|_ctx| {
        let mut out = OrderedObject::new();
        out.insert("never", Value::string("reached"));
        Ok(Value::Object(out))
    });

    let auth_crash = handler_fn(|_ctx| {
        Err(RouterError::Auth {
            internal_code: "AUTH_USER_CONTEXT_MISSING".to_string(),
            message: "no identity context".to_string(),
        })
    });

    let rbac_crash = handler_fn(|_ctx| {
        Err(RouterError::RbacDenied {
            missing: vec!["customer.read".to_string()],
        })
    });

    let asset_handler = handler_fn(|ctx| {
        let file = ctx
            .params
            .iter()
            .find(|(name, _)| name == "file")
            .and_then(|(_, v)| v.clone());
        let mut out = OrderedObject::new();
        out.insert("file", file.map(Value::string).unwrap_or(Value::Null));
        Ok(Value::Object(out))
    });

    let issues_validator: primebrick_sdk::rpc_router::BodyValidatorFn = Arc::new(|_raw| {
        Err(ValidatorThrow {
            message: "validation failed".to_string(),
            issues: Some(vec![
                ValidationIssue {
                    path: vec!["name".to_string()],
                    code: Some("too_small".to_string()),
                    message: Some("name is required".to_string()),
                },
                ValidationIssue {
                    path: vec!["address".to_string(), "zip".to_string()],
                    code: Some("invalid_string".to_string()),
                    message: Some("zip malformed".to_string()),
                },
            ]),
            preformed: None,
        })
    });

    let plain_validator: primebrick_sdk::rpc_router::BodyValidatorFn = Arc::new(|_raw| {
        Err(ValidatorThrow {
            message: "bad shape".to_string(),
            issues: None,
            preformed: None,
        })
    });

    let routes = vec![
        RpcRoute::new("GET", "/api/v1/things/:uuid/probe", probe_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/assets/:file*", asset_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/envelope/object", object_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/envelope/null", null_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/control/redirect", redirect_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/control/response", response_handler)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("POST", "/api/v1/validate/issues", never_reached.clone())
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?
            .traffic(Value::object([("ip_only".to_string(), Value::Bool(true))]))
            .body(issues_validator),
        RpcRoute::new("POST", "/api/v1/validate/plain", never_reached)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?
            .traffic(Value::object([("ip_only".to_string(), Value::Bool(true))]))
            .body(plain_validator),
        RpcRoute::new("GET", "/api/v1/crash/auth", auth_crash)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
        RpcRoute::new("GET", "/api/v1/crash/rbac", rbac_crash)
            .and_then(|r| r.auth("public"))
            .map_err(|e| e.message)?,
    ];
    make_rpc_router(routes).map_err(|e| e.message)
}

async fn fire_request(
    port: u16,
    method: &str,
    path: &str,
    headers: &[(String, String)],
    body: Option<&str>,
) -> Result<(u16, Option<String>, Option<String>, Vec<u8>), String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(|e| format!("connect: {e}"))?;
    let payload = body.unwrap_or("");
    let mut request = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    if !payload.is_empty() {
        request.push_str(&format!("content-length: {}\r\n", payload.len()));
    }
    request.push_str("\r\n");
    request.push_str(payload);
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
    let body_bytes = parts.next().unwrap_or("").as_bytes().to_vec();
    let mut lines = head.lines();
    let status_line = lines.next().unwrap_or("");
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut content_type = None;
    let mut location = None;
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-type") {
                content_type = Some(value.trim().to_string());
            }
            if name.trim().eq_ignore_ascii_case("location") {
                location = Some(value.trim().to_string());
            }
        }
    }
    Ok((status, content_type, location, body_bytes))
}

async fn execute_probe(input: &Value) -> Result<Value, String> {
    let server = create_http_server(
        0,
        ServerConfig {
            service_name: "fixture-service".to_string(),
            service_version: "0.0.0-fixture".to_string(),
            service_url: Some("http://fixture-service.local".to_string()),
            health_check: None,
            route_handler: Some(build_router()?),
            identity_exempt_paths: Vec::new(),
            internal_provenance: "off".to_string(),
        },
    )
    .await?;

    let result = async {
        let probe = obj_get(input, "probe").cloned().unwrap_or(Value::Null);
        let method = str_of(obj_get(&probe, "method")).to_string();
        let path = str_of(obj_get(&probe, "path")).to_string();
        let headers: Vec<(String, String)> = match obj_get(&probe, "headers") {
            Some(Value::Object(o)) => o
                .iter()
                .filter_map(|(k, v)| v.as_str().map(|st| (k.to_string(), st.to_string())))
                .collect(),
            _ => Vec::new(),
        };
        let body = obj_get(&probe, "body").and_then(|v| v.as_str()).map(String::from);
        let (status, content_type, location, body_bytes) =
            fire_request(server.port, &method, &path, &headers, body.as_deref()).await?;
        let text = String::from_utf8_lossy(&body_bytes).to_string();
        let body_val = primebrick_core::ext_json_parse(&text).unwrap_or(Value::string(text));
        let mut outcome_obj = OrderedObject::new();
        outcome_obj.insert("kind", Value::string("returned"));
        outcome_obj.insert("status", Value::Number(status as f64));
        outcome_obj.insert(
            "content_type",
            content_type.map(Value::string).unwrap_or(Value::Null),
        );
        outcome_obj.insert("location", location.map(Value::string).unwrap_or(Value::Null));
        outcome_obj.insert("body", body_val);
        Ok::<Value, String>(Value::object([
            ("k".to_string(), Value::string("rpc-route-dispatch-outcome")),
            ("v".to_string(), Value::Object(outcome_obj)),
        ]))
    }
    .await;

    server.close().await;
    result
}

fn construction(kind: &str) -> Result<Value, String> {
    let result: Result<(), primebrick_sdk::rpc_router::ConstructionError> = match kind {
        "no-permissions" => {
            let handler = handler_fn(|_ctx| Ok(Value::Null));
            match RpcRoute::new("GET", "/api/v1/secret", handler) {
                Ok(route) => make_rpc_router(vec![route]).map(|_| ()),
                Err(e) => Err(e),
            }
        }
        "wildcard-not-last" => {
            let handler = handler_fn(|_ctx| Ok(Value::Null));
            match RpcRoute::new("GET", "/api/v1/x/:rest*/:tail*", handler)
                .and_then(|r| r.auth("public"))
            {
                Ok(route) => make_rpc_router(vec![route]).map(|_| ()),
                Err(e) => Err(e),
            }
        }
        _ => {
            // mfa-non-user
            let handler = handler_fn(|_ctx| Ok(Value::Null));
            match RpcRoute::new("GET", "/api/v1/public-mfa", handler)
                .and_then(|r| r.auth("public"))
            {
                Ok(route) => {
                    let mut mfa = OrderedObject::new();
                    mfa.insert("action", Value::string("x"));
                    mfa.insert("target_resource", Value::string("y"));
                    make_rpc_router(vec![route.mfa(Value::Object(mfa))]).map(|_| ())
                }
                Err(e) => Err(e),
            }
        }
    };
    match result {
        Ok(()) => outcome(vec![("constructed", Value::Bool(true))]),
        Err(e) => {
            let mut obj = OrderedObject::new();
            obj.insert("kind", Value::string("threw"));
            obj.insert("error_name", Value::string(e.type_name));
            obj.insert("message", Value::string(e.message));
            Ok(Value::object([
                ("k".to_string(), Value::string("rpc-route-dispatch-outcome")),
                ("v".to_string(), Value::Object(obj)),
            ]))
        }
    }
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    if str_of(obj_get(input, "op_kind")) == "construction" {
        return construction(str_of(obj_get(input, "construction")));
    }
    execute_probe(input).await
}
