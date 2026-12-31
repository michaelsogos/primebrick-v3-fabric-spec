//! config-resolution conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust units
//! (primebrick-sdk config_loader + shared_config) against the dedicated
//! fixture broker. The adapter plays the same BE-role as the reference
//! fixture where needed: a raw capture subscriber plus a queue responder on
//! config.get answering with the sealed fixture SharedConfig. It reports raw
//! outcomes — never masks, never judges.

use std::sync::{Arc, Mutex, OnceLock};

use futures_util::StreamExt;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::config_loader::{ConfigLoader, ConfigRepositoryPort, ConfigRow};
use primebrick_sdk::message_key_provider::{MESSAGE_KEY_PART_A, MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::service_registrar::{decode_inbound_message, encode_outbound_message};
use primebrick_sdk::shared_config::{
    CONFIG_CHANGED_SUBJECT, SHARED_CONFIG_SUBJECT, fetch_shared_config, subscribe_config_changed,
};

// mirror of the python testee doctrine: literal IPv4 loopback on the
// DEDICATED fixture broker — never the main fabric broker. LIFECYCLE_NATS_URL
// override crosses the docker boundary by the runner's curated _URL rule.
const CONFIG_NATS_URL_DEFAULT: &str = "nats://127.0.0.1:4229";
// fixture-fake key material — labeled fake by construction, never a real
// secret. SAME value as the TS/python fixtures: the contract is cross-language.
const FIXTURE_PART_B: &str = "FIXTURE-FAKE-parteB-config-resolution-surface";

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
        "config-resolution-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn outcome(entries: Vec<(&str, Value)>) -> Result<Value, String> {
    let mut obj = OrderedObject::new();
    obj.insert("kind", Value::string("returned"));
    for (k, v) in entries {
        obj.insert(k, v);
    }
    Ok(Value::object([
        ("k".to_string(), Value::string("config-resolution-outcome")),
        ("v".to_string(), Value::Object(obj)),
    ]))
}

/// Wire-truth projection: every integer-valued number that crossed ext-json
/// revives as bigint in the reference model — BigInt carries the tagged
/// descriptor exactly like the TS fixture describeValue; everything else
/// passes through, containers recurse. Applied ONLY to outcomes that crossed
/// the wire — loader outcomes are pure in-process values.
fn describe_value(value: &Value) -> Value {
    match value {
        Value::BigInt(i) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(i.to_string())),
        ]),
        Value::Array(items) => Value::Array(items.iter().map(describe_value).collect()),
        Value::Object(entries) => {
            let mut out = OrderedObject::new();
            for (k, v) in entries.iter() {
                out.insert(k, describe_value(v));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

// ── loader family — pure in-process, plain values never wire-projected ─────

struct MemoryPort {
    rows: Arc<Mutex<Vec<ConfigRow>>>,
}

impl ConfigRepositoryPort for MemoryPort {
    async fn find_all(&self) -> Result<Vec<ConfigRow>, String> {
        let guard = self.rows.lock().expect("memory port lock poisoned");
        Ok(guard
            .iter()
            .map(|r| ConfigRow {
                key: r.key.clone(),
                value: r.value.clone(),
            })
            .collect())
    }
}

fn parse_rows(input: &Value, key: &str) -> Vec<ConfigRow> {
    let mut rows = Vec::new();
    if let Some(Value::Array(items)) = obj_get(input, key) {
        for item in items {
            let k = obj_get(item, "key").and_then(Value::as_str).unwrap_or("");
            let value = match obj_get(item, "value") {
                Some(Value::Str(s)) => Some(s.clone()),
                _ => None,
            };
            rows.push(ConfigRow {
                key: k.to_string(),
                value,
            });
        }
    }
    rows
}

fn opt_str_value(v: Option<String>) -> Value {
    match v {
        Some(s) => Value::string(s),
        None => Value::Null,
    }
}

async fn execute_loader(input: &Value) -> Result<Value, String> {
    let op = obj_get(input, "op_kind").and_then(Value::as_str).unwrap_or("");

    if op == "loader_preload_error" {
        let port = MemoryPort {
            rows: Arc::new(Mutex::new(Vec::new())),
        };
        let loader = ConfigLoader::new(port);
        let error = match loader.get("any_key") {
            Ok(_) => Value::Null,
            Err(e) => Value::string(e),
        };
        return outcome(vec![("error", error)]);
    }

    let shared_rows = Arc::new(Mutex::new(parse_rows(input, "rows")));
    let port = MemoryPort {
        rows: Arc::clone(&shared_rows),
    };
    let mut loader = ConfigLoader::new(port);
    loader.load().await?;

    match op {
        "loader_get" => {
            let get_present = opt_str_value(loader.get("nats_url")?);
            let get_null_valued = opt_str_value(loader.get("nullable_key")?);
            let get_absent = opt_str_value(loader.get("absent_key")?);
            let mut all = OrderedObject::new();
            for (k, v) in loader.get_all()? {
                all.insert(&k, opt_str_value(v));
            }
            outcome(vec![
                ("get_present", get_present),
                ("get_null_valued", get_null_valued),
                ("get_absent", get_absent),
                ("get_all", Value::Object(all)),
            ])
        }
        "loader_require" => {
            let capture = |key: &str| match loader.require(key) {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            let require_present = match loader.require("present_key") {
                Ok(v) => Value::string(v),
                Err(e) => Value::string(e),
            };
            outcome(vec![
                ("require_missing_error", capture("absent_key")),
                ("require_null_error", capture("null_key")),
                ("require_empty_error", capture("empty_key")),
                ("require_present_value", require_present),
            ])
        }
        "loader_typed" => {
            let to_int = |v: &str| v.parse::<i64>().unwrap_or(0);
            let get_typed_present = match loader.get_typed("http_port", to_int)? {
                Some(i) => Value::Number(i as f64),
                None => Value::Null,
            };
            let get_typed_missing = match loader.get_typed("absent_key", to_int)? {
                Some(i) => Value::Number(i as f64),
                None => Value::Null,
            };
            let require_typed_present = Value::Number(loader.require_typed("http_port", to_int)? as f64);
            let require_typed_missing_error = match loader.require_typed("absent_key", to_int) {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            outcome(vec![
                ("get_typed_present", get_typed_present),
                ("get_typed_missing", get_typed_missing),
                ("require_typed_present", require_typed_present),
                ("require_typed_missing_error", require_typed_missing_error),
            ])
        }
        "loader_invalidate" => {
            let stale = opt_str_value(loader.get("mutable_key")?);
            {
                let mut guard = shared_rows.lock().expect("memory port lock poisoned");
                *guard = parse_rows(input, "rows_after");
            }
            loader.invalidate();
            let error_after = match loader.get("mutable_key") {
                Ok(_) => Value::Null,
                Err(e) => Value::string(e),
            };
            loader.load().await?;
            let fresh = opt_str_value(loader.get("mutable_key")?);
            outcome(vec![
                ("stale_before_invalidate", stale),
                ("error_after_invalidate", error_after),
                ("fresh_after_reload", fresh),
            ])
        }
        other => Err(format!("unknown loader op {other}")),
    }
}

// ── NATS scenarios — wire-truth projected outcomes ─────────────────────────

fn fixture_shared_config() -> Value {
    let mut telemetry = OrderedObject::new();
    telemetry.insert("enabled", Value::Bool(true));
    telemetry.insert("otlp_endpoint", Value::string("http://127.0.0.1:4318"));
    telemetry.insert("sampler", Value::string("traceidratio"));
    telemetry.insert("sampler_arg", Value::Number(0.25));
    telemetry.insert("log_format", Value::string("json"));
    telemetry.insert("log_level", Value::string("debug"));

    let mut root = OrderedObject::new();
    root.insert("redis_url", Value::string("redis://127.0.0.1:6399"));
    root.insert("telemetry", Value::Object(telemetry));
    root.insert("security_rate_limit_auth_public_user_points", Value::bigint(100));
    root.insert("security_rate_limit_auth_public_user_duration_sec", Value::bigint(300));
    root.insert(
        "security_rate_limit_ip_escalation_steps_sec",
        Value::Array(vec![Value::bigint(60), Value::bigint(300), Value::bigint(900)]),
    );
    root.insert("security_rate_limit_behind_reverse_proxy", Value::Bool(true));
    root.insert("security_rate_limit_trusted_proxies", Value::string("127.0.0.1,10.0.0.0/8"));
    Value::Object(root)
}

type FrameBuffer = Arc<Mutex<Vec<(String, Value)>>>;

async fn connect_fixture() -> Result<(async_nats::Client, Arc<MessageKeyProvider>), String> {
    let url = std::env::var("LIFECYCLE_NATS_URL").unwrap_or_else(|_| CONFIG_NATS_URL_DEFAULT.to_string());
    let nc = async_nats::connect(&url)
        .await
        .map_err(|e| format!("nats connect {url}: {e}"))?;
    let provider = MessageKeyProvider::new(
        Box::new(|| {
            Box::pin(async {
                Some(MessageKeyMaterial {
                    generation: 1,
                    generations: vec![("1".to_string(), FIXTURE_PART_B.to_string())],
                })
            })
        }),
        MESSAGE_KEY_PART_A,
        std::time::Duration::from_millis(500),
    );
    provider.refresh().await;
    Ok((nc, provider))
}

async fn execute_fetch_shared(input: &Value) -> Result<Value, String> {
    let (nc, provider) = connect_fixture().await?;
    let buffer: FrameBuffer = Arc::new(Mutex::new(Vec::new()));
    let mut tasks = Vec::new();
    let mode = obj_get(input, "responder_mode").and_then(Value::as_str).unwrap_or("");

    if mode == "real" || mode == "silent" {
        // capture subscriber — wire truth that the request frame traveled.
        let mut cap_sub = nc
            .subscribe(SHARED_CONFIG_SUBJECT)
            .await
            .map_err(|e| format!("capture subscribe: {e}"))?;
        let cap_buffer = Arc::clone(&buffer);
        let cap_provider = Arc::clone(&provider);
        tasks.push(tokio::spawn(async move {
            while let Some(msg) = cap_sub.next().await {
                match decode_inbound_message(&cap_provider, &msg.payload) {
                    Ok(decoded) => cap_buffer
                        .lock()
                        .expect("capture buffer lock poisoned")
                        .push((SHARED_CONFIG_SUBJECT.to_string(), decoded)),
                    Err(e) => eprintln!("capture-drop config.get: {e}"),
                }
            }
        }));
    }
    if mode == "real" {
        // queue responder — same queue as the real BE wiring (primebrick-api).
        let mut resp_sub = nc
            .queue_subscribe(SHARED_CONFIG_SUBJECT, "primebrick-api".to_string())
            .await
            .map_err(|e| format!("responder subscribe: {e}"))?;
        let resp_provider = Arc::clone(&provider);
        let resp_nc = nc.clone();
        tasks.push(tokio::spawn(async move {
            while let Some(msg) = resp_sub.next().await {
                if decode_inbound_message(&resp_provider, &msg.payload).is_err() {
                    continue;
                }
                if let Some(reply) = &msg.reply
                    && let Ok(outbound) = encode_outbound_message(&resp_provider, &fixture_shared_config())
                {
                    let _ = resp_nc.publish(reply.to_string(), outbound.into()).await;
                }
            }
        }));
    }
    nc.flush().await.map_err(|e| format!("flush: {e}"))?;

    // the Rust fetch_shared_config cannot throw BY CONSTRUCTION — failure
    // degrades to None inside the tri-state contract, never to a throw.
    // threw is therefore structurally false, exactly what the reference
    // golden measures. None projects to JSON null (silence), Some to the
    // downloaded object — the tri-state byte contract.
    let fetched = fetch_shared_config(&nc, &provider).await;
    let threw = false;

    let frames: Vec<Value> = {
        let guard = buffer.lock().expect("capture buffer lock poisoned");
        guard
            .iter()
            .map(|(s, payload)| {
                Value::object([
                    ("subject".to_string(), Value::string(s)),
                    ("payload".to_string(), payload.clone()),
                ])
            })
            .collect()
    };

    for task in &tasks {
        task.abort();
    }
    drop(nc);

    outcome(vec![
        (
            "fetched",
            match &fetched {
                Some(v) => describe_value(v),
                None => Value::Null,
            },
        ),
        ("threw", Value::Bool(threw)),
        ("request_frames", describe_value(&Value::Array(frames))),
    ])
}

async fn execute_config_changed(input: &Value) -> Result<Value, String> {
    let (nc, provider) = connect_fixture().await?;
    let state: Arc<Mutex<(bool, Option<Value>)>> = Arc::new(Mutex::new((false, None)));
    let state_handler = Arc::clone(&state);
    let sub = subscribe_config_changed(&nc, Arc::clone(&provider), move |payload| {
        let state = Arc::clone(&state_handler);
        async move {
            let mut guard = state.lock().expect("changed state lock poisoned");
            *guard = (true, Some(payload));
        }
    })
    .await?;
    nc.flush().await.map_err(|e| format!("flush: {e}"))?;

    let keys: Vec<Value> = match obj_get(input, "keys") {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    let broadcast = Value::object([("keys".to_string(), Value::Array(keys))]);
    let outbound = encode_outbound_message(&provider, &broadcast)?;
    nc.publish(CONFIG_CHANGED_SUBJECT, outbound.into())
        .await
        .map_err(|e| format!("publish {CONFIG_CHANGED_SUBJECT}: {e}"))?;
    nc.flush().await.map_err(|e| format!("flush: {e}"))?;

    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(5000);
    loop {
        let received = state.lock().expect("changed state lock poisoned").0;
        if received || std::time::Instant::now() > deadline {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }

    let (received, payload) = {
        let guard = state.lock().expect("changed state lock poisoned");
        (guard.0, guard.1.clone())
    };
    sub.unsubscribe().await;
    drop(nc);

    outcome(vec![
        ("received", Value::Bool(received)),
        (
            "payload",
            match payload {
                Some(p) => describe_value(&p),
                None => Value::Null,
            },
        ),
    ])
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let op = obj_get(input, "op_kind").and_then(Value::as_str).unwrap_or("");
    if op.starts_with("loader_") {
        return execute_loader(input).await;
    }
    match op {
        "fetch_shared" => execute_fetch_shared(input).await,
        "config_changed" => execute_config_changed(input).await,
        other => Err(format!("unknown op_kind {other}")),
    }
}
