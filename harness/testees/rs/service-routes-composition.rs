//! service-routes-composition conformance adapter — protocol translation
//! only, zero reimplementation. Thin adapter over the REAL Rust composition
//! machinery (primebrick-sdk make_service_routes + entity router + rpc
//! router + http server). Same scenario-execution semantics as the
//! reference fixture: echo service, gateway identity headers via the real
//! serializer, admin RBAC bypass, probes over the real wire — never masked,
//! never judged.

use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{ext_json_parse, OrderedObject, Value};
use primebrick_sdk::auth_gateway::serialize_auth_user_to_headers;
use primebrick_sdk::entity_router::EntityService;
use primebrick_sdk::http_server::{create_http_server, ServerConfig};
use primebrick_sdk::openapi::RpcRouteOpenApi;
use primebrick_sdk::rpc_router::{EntityOpCta, EntityOpDecl, RouterError, RpcRoute};
use primebrick_sdk::service_routes::{
    make_service_routes, EntityRouteDecl, EntitySpecDecl, ServiceRoutesInput,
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
        "service-routes-composition-run" => {
            let rt = runtime()?;
            rt.block_on(execute_input(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

// ─── fixture identity — same shapes as the reference fixture ────────────────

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
        ("roles".to_string(), Value::Array(vec![Value::string("admin")])),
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
            Box::pin(async move { fixture_auth_config() }) as BoxFuture<'static, Value>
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

// ─── echo service — the reference echoService verbatim ─────────────────────

type OpResult = Result<Value, RouterError>;

fn echo_wrap(body: Value) -> BoxFuture<'static, OpResult> {
    Box::pin(async move { Ok(body) })
}

fn make_echo_service() -> EntityService {
    EntityService {
        list: Some(Arc::new(move |query: Value| {
            echo_wrap(Value::object([
                ("echo".to_string(), Value::string("list")),
                ("query".to_string(), query),
            ]))
        })),
        get: Some(Arc::new(move |uuid: String| {
            echo_wrap(Value::object([
                ("echo".to_string(), Value::string("get")),
                ("uuid".to_string(), Value::string(uuid)),
            ]))
        })),
        create: Some(Arc::new(move |entity: Value| {
            echo_wrap(Value::object([
                ("echo".to_string(), Value::string("create")),
                ("entity".to_string(), entity),
            ]))
        })),
        update: Some(Arc::new(move |(uuid, entity): (String, Value)| {
            echo_wrap(Value::object([
                ("echo".to_string(), Value::string("update")),
                ("uuid".to_string(), Value::string(uuid)),
                ("entity".to_string(), entity),
            ]))
        })),
        delete: Some(Arc::new(move |(uuid, version, _extra): (String, i64, Option<Value>)| {
            echo_wrap(Value::object([
                ("echo".to_string(), Value::string("delete")),
                ("uuid".to_string(), Value::string(uuid)),
                ("version".to_string(), Value::Number(version as f64)),
            ]))
        })),
        clonable: false,
        auditable: false,
        ..Default::default()
    }
}

// ─── fixture routes — reviewRoute/pingRoute verbatim ───────────────────────

fn param_of(ctx: &primebrick_sdk::rpc_router::RpcContext, name: &str) -> Option<String> {
    ctx.params
        .iter()
        .find(|(n, _)| n == name)
        .and_then(|(_, v)| v.clone())
}

fn review_route(input: &Value, copy: bool) -> RpcRoute {
    let construction = obj_get(input, "construction").and_then(Value::as_str);
    let unknown = construction == Some("unknown-entity");
    let invalid = construction == Some("invalid-chrome");
    let path = if copy {
        "/api/v1/actions/fixture-items/:uuid/review-copy"
    } else {
        "/api/v1/actions/fixture-items/:uuid/review"
    };
    let handler: primebrick_sdk::rpc_router::RpcHandlerFn = Arc::new(move |ctx| {
        let reviewed = param_of(&ctx, "uuid");
        let note = obj_get(&ctx.body, "note").cloned().unwrap_or(Value::Null);
        Box::pin(async move {
            Ok(Value::object([
                (
                    "reviewed".to_string(),
                    reviewed.map(Value::string).unwrap_or(Value::Null),
                ),
                ("note".to_string(), note),
            ]))
        }) as BoxFuture<'static, OpResult>
    });
    let route = RpcRoute::new("POST", path, handler)
        .expect("review route vocabulary")
        .permissions(vec!["fixture_item.review".to_string()])
        .body(Arc::new(|raw: Value| Ok(raw))
            as primebrick_sdk::rpc_router::BodyValidatorFn)
        .entity_op(EntityOpDecl {
            entity: if unknown {
                "missing_entity".to_string()
            } else {
                "fixture_item".to_string()
            },
            op: "review".to_string(),
            cta: Some(EntityOpCta {
                placement: Some("row".to_string()),
                icon: Some("exec-start".to_string()),
                color: Some(
                    if invalid { "destructive" } else { "success" }.to_string(),
                ),
                variant: Some("outline".to_string()),
                ..Default::default()
            }),
            crud_action: None,
            result_sheet: None,
        })
        .openapi(RpcRouteOpenApi {
            summary: Some("Review a fixture item".to_string()),
            description: Some(
                "Fixture custom operation used to measure entity_op composition.".to_string(),
            ),
            tags: Some(vec!["fixture_items".to_string()]),
            request_schema: Some(Value::object([(
                "type".to_string(),
                Value::string("object"),
            )])),
            response_schema: Some(Value::object([(
                "type".to_string(),
                Value::string("object"),
            )])),
            param_schema: None,
        });
    route
}

fn ping_route() -> RpcRoute {
    let handler: primebrick_sdk::rpc_router::RpcHandlerFn = Arc::new(move |ctx| {
        let code = param_of(&ctx, "code");
        Box::pin(async move {
            Ok(Value::object([(
                "pong".to_string(),
                code.map(Value::string).unwrap_or(Value::Null),
            )]))
        }) as BoxFuture<'static, OpResult>
    });
    RpcRoute::new("GET", "/api/v1/actions/fixture-ping/:code", handler)
        .expect("ping route vocabulary")
        .auth("public")
        .expect("public auth is vocabulary")
        .openapi(RpcRouteOpenApi {
            summary: Some("Ping the fixture service".to_string()),
            description: Some(
                "Public fixture RPC route used to measure OpenAPI derivation.".to_string(),
            ),
            tags: Some(vec!["fixture".to_string()]),
            request_schema: None,
            response_schema: Some(Value::object([
                ("type".to_string(), Value::string("object")),
                (
                    "required".to_string(),
                    Value::Array(vec![Value::string("pong")]),
                ),
                (
                    "properties".to_string(),
                    Value::object([(
                        "pong".to_string(),
                        Value::object([("type".to_string(), Value::string("string"))]),
                    )]),
                ),
            ])),
            param_schema: None,
        })
}

// ─── fixture meta — the reference fixtureMeta verbatim ─────────────────────

fn fixture_meta(input: &Value) -> Value {
    let authored_cta_override = obj_get(input, "authored_cta_override")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let construction = obj_get(input, "construction").and_then(Value::as_str);
    let authored: Vec<Value> = if authored_cta_override {
        vec![Value::object([
            ("action_name".to_string(), Value::string("review")),
            (
                "translation_key".to_string(),
                Value::string("fixture.actions.review_override"),
            ),
        ])]
    } else if construction == Some("cta-without-route") {
        vec![Value::object([
            ("action_name".to_string(), Value::string("missing_op")),
            (
                "translation_key".to_string(),
                Value::string("fixture.actions.missing"),
            ),
        ])]
    } else {
        vec![]
    };
    Value::object([
        ("uid".to_string(), Value::string("uuid")),
        ("entities_ns".to_string(), Value::string("fixture")),
        ("display_field".to_string(), Value::string("name")),
        (
            "fields".to_string(),
            Value::Array(vec![
                Value::object([
                    ("key".to_string(), Value::string("uuid")),
                    ("type".to_string(), Value::string("uuid")),
                    (
                        "label_key".to_string(),
                        Value::string("fixture.fields.uuid"),
                    ),
                ]),
                Value::object([
                    ("key".to_string(), Value::string("name")),
                    ("type".to_string(), Value::string("string")),
                    (
                        "label_key".to_string(),
                        Value::string("fixture.fields.name"),
                    ),
                ]),
            ]),
        ),
        (
            "columns".to_string(),
            Value::Array(vec![
                Value::object([
                    ("key".to_string(), Value::string("uuid")),
                    ("order".to_string(), Value::Number(1.0)),
                ]),
                Value::object([
                    ("key".to_string(), Value::string("name")),
                    ("order".to_string(), Value::Number(2.0)),
                ]),
            ]),
        ),
        (
            "table".to_string(),
            Value::object([(
                "row_custom_actions".to_string(),
                Value::Array(authored),
            )]),
        ),
    ])
}

// ─── composition — the reference buildHandler verbatim ─────────────────────

fn build_handler(
    input: &Value,
) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let construction = obj_get(input, "construction").and_then(Value::as_str);
    let routes: Vec<RpcRoute> = if construction == Some("duplicate-op") {
        vec![review_route(input, false), review_route(input, true), ping_route()]
    } else {
        vec![review_route(input, false), ping_route()]
    };

    let permissions: Vec<(String, Option<Vec<String>>)> = [
        ("meta", "fixture_item.meta"),
        ("list", "fixture_item.list"),
        ("get", "fixture_item.get"),
        ("create", "fixture_item.create"),
        ("update", "fixture_item.update"),
        ("delete", "fixture_item.delete"),
        ("export", "fixture_item.export"),
    ]
    .iter()
    .map(|(action, perm)| {
        (
            action.to_string(),
            Some(vec![perm.to_string()]),
        )
    })
    .collect();

    let composed = make_service_routes(ServiceRoutesInput {
        title: "Fixture Service".to_string(),
        version: "1.0.0".to_string(),
        description: Some("Service-routes composition fixture".to_string()),
        schemas: vec!["fixture".to_string()],
        server_url: Some("http://fixture-service.local".to_string()),
        tags: vec![(
            "fixture".to_string(),
            Some("Fixture operations".to_string()),
        )],
        entities: vec![EntityRouteDecl {
            entity_name: "fixture_item".to_string(),
            service: make_echo_service(),
            permissions,
            duplicate_disabled: false,
            meta: Some(fixture_meta(input)),
            spec: Some(EntitySpecDecl {
                tag: Some("fixture_items".to_string()),
                label: Some("fixture item".to_string()),
                list_response: None,
            }),
        }],
        rpc: vec![routes],
    })
    .map_err(|e| e.message)?;
    Ok(composed.handler)
}

// ─── probe — standard client over the real wire; capture shape is the
// service-routes fixture's: { status, content_type, body } ─────────────────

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
        .set_read_timeout(Some(std::time::Duration::from_secs(10)))
        .ok();
    stream
        .write_all(request.as_bytes())
        .map_err(|e| format!("probe write failed: {e}"))?;

    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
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

    let content_type = head
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-type") {
                Some(value.trim().to_string())
            } else {
                None
            }
        })
        .unwrap_or_default();

    // the reference capture: JSON.parse when possible, raw text otherwise.
    let text = String::from_utf8_lossy(&body_bytes).to_string();
    let body = match ext_json_parse(&text) {
        Ok(parsed) => parsed,
        Err(_) => Value::string(text),
    };

    let mut out = OrderedObject::new();
    out.insert("status", Value::Number(status as f64));
    out.insert("content_type", Value::string(content_type));
    out.insert("body", body);
    Ok(Value::Object(out))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

// ─── scenario execution — construct or serve+probe ─────────────────────────

async fn execute_input(input: &Value) -> Result<Value, String> {
    let op_kind = obj_get(input, "op_kind").and_then(Value::as_str).unwrap_or("");

    if op_kind == "construct" {
        // construction-only path: the composition either builds or throws —
        // exact boot errors, never runtime surprises.
        return match build_handler(input) {
            Ok(_handler) => Ok(outcome_wrap(Value::object([(
                "kind".to_string(),
                Value::string("constructed"),
            )]))),
            Err(message) => Ok(outcome_wrap(Value::object([
                ("kind".to_string(), Value::string("construction-error")),
                ("error_name".to_string(), Value::string("Error")),
                ("message".to_string(), Value::string(message)),
            ]))),
        };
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
    result.map(outcome_wrap)
}

fn outcome_wrap(outcome: Value) -> Value {
    Value::object([
        ("k".to_string(), Value::string("service-routes-composition-outcome")),
        ("v".to_string(), outcome),
    ])
}
