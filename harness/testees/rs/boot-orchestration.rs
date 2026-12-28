//! boot-orchestration conformance adapter — protocol translation only, zero
//! reimplementation. Mirror of `tools/boot-orchestration-fixture.ts`: spawns
//! the boot-entry subprocess (the REAL rust createMicroservice) against the
//! isolated fixture broker, playing the BE role — config.get responder,
//! service.register ack responder, lifecycle frame capture. The measured
//! outcome combines the subprocess self-report, the BE-wire frames and the
//! exit behavior — the result as the system sees it, never a judgment.

use std::sync::{Arc, Mutex, OnceLock};

use futures_util::StreamExt;
use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::message_key_provider::{MESSAGE_KEY_PART_A, MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::service_registrar::{
    decode_inbound_message, encode_outbound_message,
};

const LIFECYCLE_NATS_URL_DEFAULT: &str = "nats://127.0.0.1:4229";
const FIXTURE_PART_B: &str = "FIXTURE-FAKE-parteB-lifecycle-surface";
const FIXTURE_PART_B_GEN2: &str = "FIXTURE-FAKE-parteB-gen2-vault-hint";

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
        "boot-orchestration-run" => {
            let rt = runtime()?;
            rt.block_on(execute_scenario(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

// ── capture wiring — the BE role, shared across the batch ───────────────────

struct CapturedFrame {
    subject: String,
    payload: Value,
    raw: Vec<u8>,
}

struct Wiring {
    buffer: Arc<Mutex<Vec<CapturedFrame>>>,
}

static WIRING: OnceLock<Wiring> = OnceLock::new();

fn scenario_ports(scenario: &str) -> u16 {
    match scenario {
        "boot-happy" => 39881,
        "shutdown" => 39882,
        "degraded" => 39883,
        "remediation" => 39884,
        "unbranded" => 39885,
        "no-vault" => 39886,
        "vault-hint-matching" => 39887,
        "vault-hint-foreign-scope" => 39888,
        "vault-hint-foreign-name" => 39890,
        "vault-hint-loss" => 39891,
        _ => 39889,
    }
}

/// validateRegisterPayload — fixture-side mirror of the production BE
/// register gate: non-empty code, base_url, part_of or the registration is
/// refused. Returns null-equivalent when valid, otherwise the exact error
/// string — field names all listed.
fn validate_register_payload(payload: &Value) -> Option<String> {
    let mut missing: Vec<&str> = Vec::new();
    let obj = payload.as_object();
    let non_empty = |key: &str| {
        obj.and_then(|o| o.get(key))
            .and_then(|v| v.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    };
    if !non_empty("code") {
        missing.push("code");
    }
    if !non_empty("base_url") {
        missing.push("base_url");
    }
    if !non_empty("part_of") {
        missing.push("part_of");
    }
    if missing.is_empty() {
        return None;
    }
    Some(format!(
        "service.register rejected — missing required field(s): {} — requires non-empty code, base_url and part_of",
        missing.join(", ")
    ))
}

async fn ensure_wiring(nc: &async_nats::Client) -> Result<&'static Wiring, String> {
    if WIRING.get().is_some() {
        return Ok(WIRING.get().expect("checked"));
    }
    // the driver decodes frames sealed with EITHER generation — exactly like
    // a live BE inside the retained key window.
    let provider = MessageKeyProvider::new(
        Box::new(|| {
            Box::pin(async {
                Some(MessageKeyMaterial {
                    generation: 1,
                    generations: vec![
            ("1".to_string(), FIXTURE_PART_B.to_string()),
            ("2".to_string(), FIXTURE_PART_B_GEN2.to_string()),
                    ],
                })
            })
        }),
        MESSAGE_KEY_PART_A,
        std::time::Duration::from_millis(500),
    );
    provider.refresh().await;
    let buffer: Arc<Mutex<Vec<CapturedFrame>>> = Arc::new(Mutex::new(Vec::new()));
    for subject in [
        "service.register",
        "service.heartbeat",
        "service.unregister",
        "config.get",
        "probe.vault-hint",
    ] {
        let mut sub = nc
            .subscribe(subject)
            .await
            .map_err(|e| format!("capture subscribe {subject}: {e}"))?;
        let buffer = Arc::clone(&buffer);
        let provider = Arc::clone(&provider);
        let nc = nc.clone();
        tokio::spawn(async move {
            while let Some(msg) = sub.next().await {
                let decoded = match decode_inbound_message(&provider, &msg.payload) {
                    Ok(v) => v,
                    Err(e) => {
                        eprintln!("capture-drop {}: {e}", msg.subject);
                        continue;
                    }
                };
                buffer
                    .lock()
                    .expect("capture buffer lock poisoned")
                    .push(CapturedFrame {
                        subject: msg.subject.to_string(),
                        payload: decoded.clone(),
                        raw: msg.payload.to_vec(),
                    });
                if let Some(reply) = &msg.reply {
                    let answer = if msg.subject.as_str() == "config.get" {
                        Some(Value::object([(
                            "telemetry".to_string(),
                            Value::object([("enabled".to_string(), Value::Bool(false))]),
                        )]))
                    } else if msg.subject.as_str() == "service.register" {
                        match validate_register_payload(&decoded) {
                            None => Some(Value::object([(
                                "registered".to_string(),
                                Value::Bool(true),
                            )])),
                            Some(error) => Some(Value::object([
                                ("registered".to_string(), Value::Bool(false)),
                                ("error".to_string(), Value::string(error)),
                            ])),
                        }
                    } else {
                        None
                    };
                    if let Some(answer) = answer
                        && let Ok(outbound) = encode_outbound_message(&provider, &answer)
                    {
                        let _ = nc.publish(reply.to_string(), outbound.into()).await;
                    }
                }
            }
        });
    }
    nc.flush().await.map_err(|e| format!("flush: {e}"))?;
    let wiring = Wiring { buffer };
    let _ = WIRING.set(wiring);
    Ok(WIRING.get().expect("just set"))
}

/// raw envelope gen read — the envelope is ext-json with plaintext metadata
/// (`{enc, gen, iv, data}`); the generation tag is readable without the key.
fn raw_envelope_gen(raw: &[u8]) -> Value {
    let text = String::from_utf8_lossy(raw);
    match primebrick_core::ext_json_parse(text.trim()) {
        Ok(v) => match obj_get(&v, "gen") {
            Some(Value::BigInt(g)) => Value::Number(g.to_string().parse::<f64>().unwrap_or(0.0)),
            Some(other) => other.clone(),
            None => Value::Null,
        },
        Err(_) => Value::Null,
    }
}

async fn execute_scenario(input: &Value) -> Result<Value, String> {
    let scenario = obj_get(input, "scenario")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let url = std::env::var("LIFECYCLE_NATS_URL").unwrap_or_else(|_| LIFECYCLE_NATS_URL_DEFAULT.to_string());
    let nc = async_nats::connect(&url)
        .await
        .map_err(|e| format!("nats connect {url}: {e}"))?;
    let wiring = ensure_wiring(&nc).await?;
    let port = scenario_ports(&scenario);
    let frames_before = wiring.buffer.lock().expect("poisoned").len();

    // spawn the boot-entry subprocess — the same composite binary in its
    // fixture-service mode, every input riding process env.
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let trace_path = std::env::temp_dir().join(format!("boot-trace-{port}-{}.jsonl", std::process::id()));
    let _ = std::fs::remove_file(&trace_path);
    let mut child = tokio::process::Command::new(exe)
        .arg("--boot-entry")
        .env("BOOT_SCENARIO", &scenario)
        .env("BOOT_HTTP_PORT", port.to_string())
        .env("BOOT_NATS_URL", &url)
        .env("BOOT_TRACE_FILE", &trace_path)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("spawn boot-entry: {e}"))?;

    let mut stdout_pipe = child.stdout.take().expect("piped");
    let mut stderr_pipe = child.stderr.take().expect("piped");

    // collect stdout/stderr concurrently — the BOOT-OUTCOME marker line is
    // the subprocess self-report boundary.
    use tokio::io::{AsyncBufReadExt, BufReader};
    let (outcome_tx, outcome_rx) = tokio::sync::oneshot::channel::<Option<Value>>();
    let stdout_task = tokio::spawn(async move {
        let mut lines = BufReader::new(&mut stdout_pipe).lines();
        let mut outcome = None;
        let mut rest = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(marker) = line.strip_prefix("BOOT-OUTCOME:") {
                outcome = primebrick_core::ext_json_parse(marker).ok();
            } else {
                rest.push_str(&line);
                rest.push('\n');
            }
        }
        let _ = outcome_tx.send(outcome);
        rest
    });
    let stderr_task = tokio::spawn(async move {
        let mut lines = BufReader::new(&mut stderr_pipe).lines();
        let mut noise = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            // mirror of the reference filter: the service's own tagged log
            // lines are its logging, never spawn errors.
            if !line.contains("[primebrick-bootfixture") && noise.len() < 400 {
                noise.push_str(&line);
                noise.push('\n');
            }
        }
        noise
    });

    // bounded wait on the outcome marker, then let the wire settle exactly
    // like the reference driver — shutdown needs the longer window.
    let outcome_json = tokio::time::timeout(std::time::Duration::from_secs(45), outcome_rx)
        .await
        .ok()
        .and_then(|r| r.ok())
        .flatten();

    let settle_ms: u64 = if scenario == "shutdown" { 2500 } else { 1500 };
    tokio::time::sleep(std::time::Duration::from_millis(settle_ms)).await;

    // harvest the exit — shutdown self-exits through the graceful path; the
    // other scenarios self-exit after the outcome print.
    let exit_code: Value = match tokio::time::timeout(
        std::time::Duration::from_secs(8),
        child.wait(),
    )
    .await
    {
        Ok(Ok(status)) => match status.code() {
            Some(code) => Value::Number(code as f64),
            None => Value::Null,
        },
        _ => {
            let _ = child.kill().await;
            Value::Null
        }
    };

    stdout_task.abort();
    let spawn_noise = stderr_task.await.unwrap_or_default();
    let spawn_error = if spawn_noise.trim().is_empty() {
        Value::Null
    } else {
        Value::string(spawn_noise.trim_end().chars().take(400).collect::<String>())
    };

    // trace — the file is the primary channel (write races on stdout are
    // impossible by construction), exactly like the reference fixture.
    let mut trace: Vec<Value> = Vec::new();
    if let Ok(raw) = std::fs::read_to_string(&trace_path) {
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            if let Ok(v) = primebrick_core::ext_json_parse(line) {
                trace.push(v);
            }
        }
    }
    let _ = std::fs::remove_file(&trace_path);

    let outcome_obj = outcome_json.as_ref().and_then(|v| v.as_object());
    let outcome_get = |key: &str| -> Value {
        outcome_obj
            .and_then(|o| o.get(key).cloned())
            .unwrap_or(Value::Null)
    };

    // frames of THIS scenario — buffer positions before/after bracket them.
    let frames: Vec<CapturedFrame> = {
        let guard = wiring.buffer.lock().expect("poisoned");
        guard
            .iter()
            .skip(frames_before)
            .map(|f| CapturedFrame {
                subject: f.subject.clone(),
                payload: f.payload.clone(),
                raw: f.raw.clone(),
            })
            .collect()
    };

    let register = frames.iter().find(|f| f.subject == "service.register");
    let register_payload = match register {
        None => Value::Null,
        Some(frame) => {
            let payload = &frame.payload;
            let endpoints = obj_get(payload, "endpoints");
            let endpoint_keys: Vec<Value> = endpoints
                .and_then(|e| e.as_object())
                .map(|o| {
                    let mut keys: Vec<String> = o.iter().map(|(k, _)| k.to_string()).collect();
                    keys.sort();
                    keys
                })
                .unwrap_or_default()
                .into_iter()
                .map(Value::string)
                .collect();
            let event_subjects: Vec<Value> = endpoints
                .and_then(|e| obj_get(e, "events"))
                .and_then(|e| obj_get(e, "emits"))
                .and_then(|e| match e {
                    Value::Array(items) => Some(items.clone()),
                    _ => None,
                })
                .unwrap_or_default()
                .iter()
                .filter_map(|item| obj_get(item, "subject").cloned())
                .collect();
            Value::object([
                (
                    "code".to_string(),
                    obj_get(payload, "code").cloned().unwrap_or(Value::Null),
                ),
                (
                    "service_version".to_string(),
                    obj_get(payload, "service_version").cloned().unwrap_or(Value::Null),
                ),
                (
                    "base_url".to_string(),
                    obj_get(payload, "base_url").cloned().unwrap_or(Value::Null),
                ),
                (
                    "part_of".to_string(),
                    obj_get(payload, "part_of").cloned().unwrap_or(Value::Null),
                ),
                ("endpoint_keys".to_string(), Value::Array(endpoint_keys)),
                (
                    "entities".to_string(),
                    endpoints
                        .and_then(|e| obj_get(e, "entities").cloned())
                        .unwrap_or(Value::Null),
                ),
                ("event_subjects".to_string(), Value::Array(event_subjects)),
            ])
        }
    };

    let heartbeat_health = frames
        .iter()
        .find(|f| f.subject == "service.heartbeat")
        .and_then(|f| obj_get(&f.payload, "checks").cloned())
        .unwrap_or(Value::Null);

    let mut outcome = OrderedObject::new();
    outcome.insert("scenario", Value::string(&scenario));
    outcome.insert("boot_error", outcome_get("boot_error"));
    outcome.insert("trace", Value::Array(trace));
    outcome.insert("onready_count", outcome_get("onready_count"));
    outcome.insert("probes", outcome_get("probes"));
    outcome.insert("register_payload", register_payload);
    outcome.insert("heartbeat_health", heartbeat_health);
    outcome.insert("exit_code", exit_code);
    outcome.insert("spawn_error", spawn_error);

    if scenario.starts_with("vault-hint") {
        let probe_frames: Vec<Value> = frames
            .iter()
            .filter(|f| f.subject == "probe.vault-hint")
            .map(|f| {
                Value::object([
                    ("gen".to_string(), raw_envelope_gen(&f.raw)),
                    ("payload".to_string(), f.payload.clone()),
                ])
            })
            .collect();
        outcome.insert("probe_frames", Value::Array(probe_frames));
    }

    Ok(Value::object([
        ("k".to_string(), Value::string("boot-orchestration-outcome")),
        ("v".to_string(), Value::Object(outcome)),
    ]))
}
