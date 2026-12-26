//! entity-meta-derivation conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust meta-derivation
//! machinery (primebrick-dal-pg meta_derivation — the runtime port of the
//! reference getEntityPersistenceMeta cascade). Per harness/testee-protocol.md
//! entity-meta-derivation-run op: materialize the wire-shaped declaration,
//! derive the persistence meta, report the raw outcome — never mask, never
//! judge.
//!
//! The outcome capture mirrors the reference exactly: a positive derivation
//! yields the serialized meta directly; a fail-closed validation refusal
//! yields {thrown} with the byte-exact error text — the TS error-class
//! prefix (TypeError/Error) included, carried by the two-variant DeriveError
//! of the ported machine. The refusal IS the outcome, measured like any
//! other contract — 41 of the 66 frozen cases are refusals.
//!
//! Input transport is ext-json: integers arrive as BigInt and numeric facts
//! are accepted in both numeric forms — the re-typing IS the honest mirror
//! of the reference JSON.parse boundary, never a divergence.

use primebrick_core::Value;
use primebrick_dal_pg::meta_derivation::derive_outcome;

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "entity-meta-derivation-run" => {
            let decl = obj_get(input, "decl").cloned().unwrap_or(Value::Null);
            let outcome = match derive_outcome(&decl) {
                Ok(meta) => meta,
                Err(err) => Value::object([("thrown".to_string(), Value::string(err.render()))]),
            };
            Ok(Value::object([
                ("k".to_string(), Value::string("entity-meta-derivation-outcome")),
                ("v".to_string(), outcome),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
