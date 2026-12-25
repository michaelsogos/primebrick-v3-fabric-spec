//! microservice-boot-env rs adapter — real boot-env preflight contract.
//!
//! One scenario per op call, isolated: the process env keys in the
//! DATABASE_*/DB_*/CUSTOM_* families are snapshotted and cleared, the case
//! input is applied, the REAL sdk-rs preflight runs against a fresh tmpdir
//! carrying the optional `.env` fixture, then every mutation is restored —
//! the exact dance of the reference fixture (`tools/boot-env-fixture.ts`).
//!
//! Soundness of the unsafe env mutation: the batch protocol loop is
//! single-threaded and each scenario restores before the next begins — the
//! mutation is process-local and serialized by construction.

use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::env::{EnvSpec, assert_db_env, assert_valid_schema_list, require_env};

const ENV_SCHEMA: &[EnvSpec] = &[
    EnvSpec { key: "CUSTOM_REQUIRED", required: true, default: None, description: Some("fixture required value") },
    EnvSpec { key: "CUSTOM_DEFAULTED", required: false, default: Some("fallback-value"), description: None },
];

fn reserved(key: &str) -> bool {
    key.starts_with("DATABASE_") || key.starts_with("DB_") || key.starts_with("CUSTOM_")
}

/// RAII restoration of the process env — the fixture's finally block.
struct EnvRestore {
    saved: Vec<(String, String)>,
}

impl EnvRestore {
    fn capture() -> Self {
        let mut saved = Vec::new();
        for (k, v) in std::env::vars() {
            if reserved(&k) {
                saved.push((k, v));
            }
        }
        for (k, _) in &saved {
            // SAFETY: single-threaded batch loop — see module docs.
            unsafe { std::env::remove_var(k) };
        }
        Self { saved }
    }
}

impl Drop for EnvRestore {
    fn drop(&mut self) {
        for (k, _) in std::env::vars() {
            if reserved(&k) {
                // SAFETY: single-threaded batch loop — see module docs.
                unsafe { std::env::remove_var(&k) };
            }
        }
        for (k, v) in &self.saved {
            // SAFETY: single-threaded batch loop — see module docs.
            unsafe { std::env::set_var(k, v) };
        }
    }
}

fn run_case(input: &Value) -> Value {
    let obj = input.as_object().cloned().unwrap_or_default();
    let guard = EnvRestore::capture();

    // Fresh tmpdir — the .env fixture lives there, never in a shared path.
    let cwd = std::env::temp_dir().join(format!("boot-env-fixture-{}-{}", std::process::id(), nanos()));
    let _ = std::fs::create_dir_all(&cwd);

    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| execute_scenario(obj, &cwd)));
    let _ = std::fs::remove_dir_all(&cwd);
    drop(guard);

    match outcome {
        Ok(v) => v,
        Err(_) => threw("panic inside scenario execution"),
    }
}

fn nanos() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn execute_scenario(obj: OrderedObject, cwd: &std::path::Path) -> Value {
    if let Some(url) = obj.get("database_url").and_then(|v| v.as_str()) {
        // SAFETY: single-threaded batch loop — see module docs.
        unsafe { std::env::set_var("DATABASE_URL", url) };
    }
    if let Some(v) = obj.get("custom_required").and_then(|v| v.as_str()) {
        // SAFETY: single-threaded batch loop — see module docs.
        unsafe { std::env::set_var("CUSTOM_REQUIRED", v) };
    }
    if let Some(Value::Object(extra)) = obj.get("process_extra") {
        for (k, v) in extra.iter() {
            if let Some(s) = v.as_str() {
                // SAFETY: single-threaded batch loop — see module docs.
                unsafe { std::env::set_var(k, s) };
            }
        }
    }
    if let Some(dotenv) = obj.get("dotenv").and_then(|v| v.as_str()) {
        let _ = std::fs::write(cwd.join(".env"), dotenv);
    }

    // The exact reference sequence — the first throw wins.
    let result = (|| {
        let db = assert_db_env(cwd)?;
        let env = require_env(ENV_SCHEMA)?;
        let schemas: Vec<String> = obj
            .get("schemas")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|s| s.as_str().map(str::to_string)).collect())
            .unwrap_or_default();
        let schemas = assert_valid_schema_list(&schemas)?;
        Ok::<_, String>((db, env, schemas))
    })();

    match result {
        Ok((db, env, schemas)) => {
            let mut env_obj = OrderedObject::new();
            for (k, v) in env {
                if let Some(s) = v {
                    // undefined values never reach the wire — JSON.stringify
                    // drops them in the reference exactly the same way.
                    env_obj.insert(k, Value::string(s));
                }
            }
            let mut schemas_arr = Vec::new();
            for s in schemas {
                schemas_arr.push(Value::string(s));
            }
            Value::object([
                ("kind".to_string(), Value::string("resolved")),
                ("database_url".to_string(), Value::string(db.url)),
                ("env".to_string(), Value::Object(env_obj)),
                ("schemas".to_string(), Value::Array(schemas_arr)),
            ])
        }
        Err(message) => threw(&message),
    }
}

fn threw(message: &str) -> Value {
    Value::object([
        ("kind".to_string(), Value::string("threw")),
        ("error_name".to_string(), Value::string("Error")),
        ("message".to_string(), Value::string(message)),
    ])
}

pub fn execute_op(input: &Value) -> Result<Value, String> {
    Ok(Value::object([
        ("k".to_string(), Value::string("microservice-boot-env-outcome")),
        ("v".to_string(), run_case(input)),
    ]))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "microservice-boot-env-run" => execute_op(input),
        other => Err(format!("unknown op '{other}'")),
    }
}
