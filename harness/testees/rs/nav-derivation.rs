//! nav-derivation conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust nav
//! derivation machinery (primebrick-core nav_tree + primebrick-sdk
//! nav_derivation). Per harness/testee-protocol.md nav-derivation-run op:
//! derive the module navigation tree from the snake_case wire-shaped
//! scenario documents, report the raw outcome — never mask, never judge.
//!
//! The rs port consumes the snake_case documents natively — the same honest
//! reading the python mirror performs; the camelCase mapping exists only in
//! the TS executor, never in the derivation.

use primebrick_core::Value;
use primebrick_sdk::nav_derivation::derive_entity_nav;

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "nav-derivation-run" => {
            let empty = Vec::new();
            let decls: &[Value] = obj_get(input, "decls")
                .and_then(Value::as_array)
                .unwrap_or(&empty);
            let nav = obj_get(input, "nav").cloned().unwrap_or(Value::Null);
            let opts = obj_get(input, "opts").cloned().unwrap_or(Value::Null);
            let outcome = match derive_entity_nav(decls, &nav, &opts) {
                Ok(derived) => Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), derived),
                ]),
                Err(msg) => Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(format!("Error: {msg}"))),
                    ("error_code".to_string(), Value::Null),
                ]),
            };
            Ok(Value::object([
                ("k".to_string(), Value::string("nav-derivation-outcome")),
                ("v".to_string(), outcome),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
