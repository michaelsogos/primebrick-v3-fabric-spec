//! message-key-provider rs adapter — real provider over the shared fixture
//! scenarios. Mirror of the python/ts testee byte-equivalent output shape.

use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use primebrick_core::Value;
use primebrick_sdk::message_key_provider::{MessageKeyMaterial, MessageKeyProvider};

const PART_A: &str = "fixture-part-a";

fn material(generation: i64, gens: &[(&str, &str)]) -> MessageKeyMaterial {
    MessageKeyMaterial {
        generation,
        generations: gens.iter().map(|(g, b)| (g.to_string(), b.to_string())).collect(),
    }
}

fn material_12() -> MessageKeyMaterial {
    material(2, &[("1", "part-b-gen-1"), ("2", "part-b-gen-2")])
}

fn material_23() -> MessageKeyMaterial {
    material(3, &[("2", "part-b-gen-2"), ("3", "part-b-gen-3")])
}

fn material_absent_current() -> MessageKeyMaterial {
    material(4, &[("2", "part-b-gen-2"), ("3", "part-b-gen-3")])
}

fn b64(key: Option<[u8; 32]>) -> Value {
    match key {
        Some(k) => Value::string(URL_SAFE_NO_PAD.encode(k)),
        None => Value::Null,
    }
}

fn current(provider: &MessageKeyProvider) -> Value {
    match provider.current_key() {
        Some((key, generation)) => Value::object([
            ("generation".to_string(), Value::bigint(generation)),
            ("key".to_string(), Value::string(URL_SAFE_NO_PAD.encode(key))),
        ]),
        None => Value::Null,
    }
}

fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RUNTIME: std::sync::OnceLock<Result<tokio::runtime::Runtime, String>> =
        std::sync::OnceLock::new();
    RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| format!("runtime build failed: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

async fn execute_scenario(scenario: &str) -> Result<Value, String> {
    // Shared mutable material — the fixture's `let material` closure capture,
    // expressed in honest rust ownership. current_thread runtime: the mutex
    // never contends.
    let shared = Arc::new(Mutex::new(Some(material_12())));
    if scenario == "missing-material-not-ready" {
        *shared.lock().map_err(|e| e.to_string())? = None;
    }
    if scenario == "current-generation-absent-not-ready" {
        *shared.lock().map_err(|e| e.to_string())? = Some(material_absent_current());
    }
    let reader_material = Arc::clone(&shared);
    let reader = Box::new(move || {
        let m = Arc::clone(&reader_material);
        Box::pin(async move {
            m.lock().ok().and_then(|guard| {
                guard.as_ref().map(|mat| MessageKeyMaterial {
                    generation: mat.generation,
                    generations: mat.generations.clone(),
                })
            })
        })
            as std::pin::Pin<Box<dyn std::future::Future<Output = Option<MessageKeyMaterial>> + Send>>
    });
    let provider = MessageKeyProvider::new(reader, PART_A, std::time::Duration::from_millis(60_000));
    provider.refresh().await;

    let out = match scenario {
        "boot-refresh-ready-current-key" => Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            ("current".to_string(), current(&provider)),
        ]),
        "window-old-generation-openable" => Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            ("generation".to_string(), Value::bigint(1)),
            ("key".to_string(), b64(provider.key_for_generation(1))),
        ]),
        "refresh-rotation-swaps-current" => {
            let before = current(&provider);
            *shared.lock().map_err(|e| e.to_string())? = Some(material_23());
            provider.refresh().await;
            Value::object([
                ("before".to_string(), before),
                ("after".to_string(), current(&provider)),
                (
                    "old_generation_key".to_string(),
                    b64(provider.key_for_generation(2)),
                ),
            ])
        }
        "missing-material-not-ready" => Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            ("current".to_string(), current(&provider)),
            (
                "key_for_generation".to_string(),
                b64(provider.key_for_generation(2)),
            ),
        ]),
        "current-generation-absent-not-ready" => Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            ("current".to_string(), current(&provider)),
        ]),
        "unknown-generation-miss" => Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            ("generation".to_string(), Value::bigint(9)),
            ("key".to_string(), b64(provider.key_for_generation(9))),
        ]),
        other => return Err(format!("unknown scenario {other}")),
    };
    Ok(out)
}

fn execute_op(input: &Value) -> Result<Value, String> {
    let scenario = input
        .as_object()
        .and_then(|o| o.get("scenario"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let rt = runtime()?;
    let v = rt.block_on(execute_scenario(&scenario))?;
    Ok(Value::object([
        ("k".to_string(), Value::string("message-key-provider-outcome")),
        ("v".to_string(), v),
    ]))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "message-key-provider-run" => execute_op(input),
        other => Err(format!("unknown op '{other}'")),
    }
}
