//! service-lifecycle conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust
//! ServiceRegistrar (primebrick-sdk service_registrar) against the dedicated
//! fixture broker. The adapter plays the same BE-role capture as the
//! reference fixture: subscribe the fixed lifecycle subjects, unseal frames
//! with fixture key material, answer service.register with a sealed ack.
//! It reports raw outcomes — never masks, never judges.

use std::sync::{Arc, Mutex, OnceLock};

use futures_util::StreamExt;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::message_key_provider::{MESSAGE_KEY_PART_A, MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::service_registrar::{
    SERVICE_SUBJECT_GATEWAY_ONLINE, SERVICE_SUBJECT_HEARTBEAT, SERVICE_SUBJECT_REGISTER,
    SERVICE_SUBJECT_UNREGISTER, ServiceRegistrar, encode_outbound_message,
};

// mirror of the python testee doctrine: literal IPv4 loopback on the
// DEDICATED fixture broker — never the main fabric broker. LIFECYCLE_NATS_URL
// override crosses the docker boundary by the runner's curated _URL rule.
const LIFECYCLE_NATS_URL_DEFAULT: &str = "nats://127.0.0.1:4229";
// fixture-fake key material — labeled fake by construction, never a real
// secret. SAME value as the TS/python fixtures: the contract is cross-language.
const FIXTURE_PART_B: &str = "FIXTURE-FAKE-parteB-lifecycle-surface";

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
        "service-lifecycle-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

/// Wire-truth projection: every integer-valued number that crossed ext-json
/// revives as bigint in the reference model — BigInt carries the tagged
/// descriptor exactly like the TS fixture describeValue; everything else
/// passes through, containers recurse.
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

type FrameBuffer = Arc<Mutex<Vec<(String, Value)>>>;

struct Capture {
    buffer: FrameBuffer,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

/// BE-role wiring: subscribe the fixed lifecycle subjects, unseal with the
/// fixture key, answer service.register with a sealed ack when a reply
/// subject travels — the exact mirror of the reference fixture capture.
async fn wire_fixture(nc: &async_nats::Client, provider: &Arc<MessageKeyProvider>) -> Result<Capture, String> {
    let buffer: FrameBuffer = Arc::new(Mutex::new(Vec::new()));
    let mut tasks = Vec::new();
    for subject in [SERVICE_SUBJECT_REGISTER, SERVICE_SUBJECT_HEARTBEAT, SERVICE_SUBJECT_UNREGISTER] {
        let mut sub = nc
            .subscribe(subject)
            .await
            .map_err(|e| format!("capture subscribe {subject}: {e}"))?;
        let buffer = Arc::clone(&buffer);
        let provider = Arc::clone(provider);
        let nc = nc.clone();
        tasks.push(tokio::spawn(async move {
            while let Some(msg) = sub.next().await {
                let decoded = match primebrick_sdk::service_registrar::decode_inbound_message(&provider, &msg.payload) {
                    Ok(v) => v,
                    Err(e) => {
                        eprintln!("capture-drop {}: {e}", msg.subject);
                        continue;
                    }
                };
                buffer
                    .lock()
                    .expect("capture buffer lock poisoned")
                    .push((msg.subject.to_string(), decoded));
                if msg.subject.as_str() == SERVICE_SUBJECT_REGISTER
                    && let Some(reply) = &msg.reply
                {
                    let ack = Value::object([("registered".to_string(), Value::Bool(true))]);
                    if let Ok(outbound) = encode_outbound_message(&provider, &ack) {
                        let _ = nc.publish(reply.to_string(), outbound.into()).await;
                    }
                }
            }
        }));
    }
    nc.flush().await.map_err(|e| format!("flush: {e}"))?;
    Ok(Capture { buffer, tasks })
}

async fn wait_for_frames(buffer: &FrameBuffer, subject: &str, count: usize, timeout_ms: u64) -> Vec<Value> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
    loop {
        let found: Vec<Value> = {
            let guard = buffer.lock().expect("capture buffer lock poisoned");
            guard
                .iter()
                .filter(|(s, _)| s == subject)
                .map(|(s, payload)| {
                    Value::object([
                        ("subject".to_string(), Value::string(s)),
                        ("payload".to_string(), payload.clone()),
                    ])
                })
                .collect()
        };
        if found.len() >= count || std::time::Instant::now() > deadline {
            return found;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

/// Fixture input → registrar config: fixture defaults merged under the
/// declared config, is_default/label_key filtered out (the snake_case keys
/// that never reached the measured TS payload — absent from every golden),
/// heartbeat interval pinned to 60s (compressed to 200ms by the periodic
/// op, never by input).
fn scenario_config(raw_config: Option<&Value>) -> OrderedObject {
    let mut merged = OrderedObject::new();
    merged.insert("service_code", Value::string("lifecycle_spec"));
    merged.insert("base_url", Value::string("http://127.0.0.1:9999"));
    merged.insert("endpoints", Value::object([]));
    merged.insert("part_of", Value::string("spec"));
    merged.insert("service_version", Value::string("0.1.0"));
    merged.insert("name", Value::string("@primebrick/fabric-spec"));
    if let Some(Value::Object(cfg)) = raw_config {
        for (k, v) in cfg.iter() {
            if k == "is_default" || k == "label_key" {
                continue;
            }
            merged.insert(k, v.clone());
        }
    }
    merged.insert("heartbeat_interval_ms", Value::bigint(60000));
    merged
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let url = std::env::var("LIFECYCLE_NATS_URL").unwrap_or_else(|_| LIFECYCLE_NATS_URL_DEFAULT.to_string());
    let nc = async_nats::connect(&url)
        .await
        .map_err(|e| format!("nats connect {url}: {e}"))?;
    let provider = MessageKeyProvider::new(
        Box::new(|| {
            Box::pin(async {
                Some(MessageKeyMaterial {
                    generation: 1,
                    generations: vec![
            ("1".to_string(), FIXTURE_PART_B.to_string()),
                    ],
                })
            })
        }),
        MESSAGE_KEY_PART_A,
        std::time::Duration::from_millis(500),
    );
    provider.refresh().await;
    let capture = wire_fixture(&nc, &provider).await?;

    let outcome = execute_op(input, &nc, &provider, &capture).await;

    // teardown mirroring the reference finally: capture tasks die, the
    // connection closes — zero residue on the shared fixture broker.
    for task in &capture.tasks {
        task.abort();
    }
    drop(nc);

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("service-lifecycle-outcome")),
        ("v".to_string(), describe_value(&outcome)),
    ]))
}

fn build_registrar(
    nc: &async_nats::Client,
    provider: &Arc<MessageKeyProvider>,
    input: &Value,
    op_kind: &str,
) -> Arc<ServiceRegistrar<MessageKeyProvider>> {
    let mut cfg = scenario_config(obj_get(input, "config"));
    if op_kind == "periodic_reregister" {
        // compressed-time cadence, exact mirror of the TS fixture op:
        // the scenario timing is part of the OP semantics, never of the input
        cfg.insert("heartbeat_interval_ms", Value::bigint(200));
    }
    let with_health = obj_get(input, "with_health_check")
        .and_then(|v| match v {
            Value::Bool(b) => Some(*b),
            _ => None,
        })
        .unwrap_or(false);
    let health_check: Option<primebrick_sdk::service_registrar::HealthCheckFn> = if with_health {
        Some(Box::new(|| {
            Box::pin(async {
                Value::object([
                    ("http_healthy".to_string(), Value::Bool(true)),
                    (
                        "checks".to_string(),
                        Value::object([(
                            "fixture_probe".to_string(),
                            Value::object([("ok".to_string(), Value::Bool(true))]),
                        )]),
                    ),
                ])
            })
        }))
    } else {
        None
    };
    Arc::new(ServiceRegistrar::new(
        nc.clone(),
        Arc::clone(provider),
        cfg,
        health_check,
        "@primebrick/fabric-spec",
        None,
    ))
}

async fn execute_op(
    input: &Value,
    nc: &async_nats::Client,
    provider: &Arc<MessageKeyProvider>,
    capture: &Capture,
) -> Result<Value, String> {
    let op_kind = obj_get(input, "op_kind")
        .and_then(|v| v.as_str())
        .ok_or("missing op_kind")?
        .to_string();
    let registrar = build_registrar(nc, provider, input, &op_kind);
    let buffer = &capture.buffer;

    match op_kind.as_str() {
        "register" => {
            registrar.register().await;
            let frames = wait_for_frames(buffer, SERVICE_SUBJECT_REGISTER, 1, 5000).await;
            Ok(outcome_returned(vec![("frames".to_string(), Value::Array(frames))]))
        }
        "heartbeat" => {
            registrar.register().await;
            buffer.lock().expect("capture buffer lock poisoned").clear();
            registrar.start_heartbeat().await;
            let frames = wait_for_frames(buffer, SERVICE_SUBJECT_HEARTBEAT, 1, 5000).await;
            registrar.stop_heartbeat().await;
            let arrived = !frames.is_empty();
            Ok(outcome_returned(vec![
                ("arrived_before_interval".to_string(), Value::Bool(arrived)),
                ("frames".to_string(), Value::Array(frames)),
            ]))
        }
        "unregister" => {
            registrar.unregister().await.map_err(|e| e)?;
            let frames = wait_for_frames(buffer, SERVICE_SUBJECT_UNREGISTER, 1, 5000).await;
            Ok(outcome_returned(vec![("frames".to_string(), Value::Array(frames))]))
        }
        "periodic_reregister" => {
            // rendezvous-by-repetition contract (R.48): after the boot
            // registration, service.register frames must keep arriving on the
            // heartbeat cadence with NO external trigger at all. Count-based
            // waiting (never wall-clock windowing): two re-registration frames
            // within the timeout prove convergence structurally, on any host load.
            registrar.register().await;
            buffer.lock().expect("capture buffer lock poisoned").clear();
            registrar.start_heartbeat().await;
            let frames = wait_for_frames(buffer, SERVICE_SUBJECT_REGISTER, 2, 8000).await;
            registrar.stop_heartbeat().await;
            let converged = frames.len() >= 2;
            Ok(outcome_returned(vec![
                ("converged_without_beacon".to_string(), Value::Bool(converged)),
                ("frames".to_string(), Value::Array(frames)),
            ]))
        }
        "gateway_reconnect" => {
            // The inverted beacon contract (R.50 — mirror of the TS fixture):
            // the registrar must IGNORE a sealed gateway_online frame —
            // convergence is rendezvous-by-repetition only. Fixed 3s
            // observation window: absence cannot be count-based; a reacting
            // implementation fires within milliseconds, so the width is
            // empirical margin. This scenario never starts the heartbeat.
            registrar.register().await;
            buffer.lock().expect("capture buffer lock poisoned").clear();
            let beacon = Value::object([("at".to_string(), Value::string("2026-01-02T03:04:05.000Z"))]);
            let outbound = encode_outbound_message(provider, &beacon)?;
            nc.publish(SERVICE_SUBJECT_GATEWAY_ONLINE, outbound.into())
                .await
                .map_err(|e| format!("beacon publish: {e}"))?;
            tokio::time::sleep(std::time::Duration::from_millis(3000)).await;
            let frames: Vec<Value> = {
                let guard = buffer.lock().expect("capture buffer lock poisoned");
                guard
                    .iter()
                    .filter(|(s, _)| s == SERVICE_SUBJECT_REGISTER)
                    .map(|(s, payload)| {
                        Value::object([
                            ("subject".to_string(), Value::string(s)),
                            ("payload".to_string(), payload.clone()),
                        ])
                    })
                    .collect()
            };
            let ignored = frames.is_empty();
            Ok(outcome_returned(vec![
                ("beacon_ignored".to_string(), Value::Bool(ignored)),
                ("frames".to_string(), Value::Array(frames)),
            ]))
        }
        other => Err(format!("unknown op_kind {other}")),
    }
}

fn outcome_returned(extra: Vec<(String, Value)>) -> Value {
    let mut entries = vec![("kind".to_string(), Value::string("returned"))];
    entries.extend(extra);
    Value::object(entries)
}
