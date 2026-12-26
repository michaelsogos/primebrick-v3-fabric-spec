//! schema-ddl-generation conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust schema-diff
//! machinery (primebrick-dal-pg schema_diff — the port of the reference
//! build-entity-snapshot/compareSnapshots/emit-sql-patch pipeline). Per
//! harness/testee-protocol.md schema-ddl-generation-run op: materialize the
//! wire-shaped declaration set, emit the SQL patch bytes, report the raw
//! outcome — never mask, never judge.
//!
//! The outcome capture mirrors the reference exactly: a positive emission
//! yields {patch} with the exact bytes the production pipeline emits
//! (generatedAt normalized by the fixture contract — the clock is noise,
//! never contract); a derivation refusal — invalid declarations are
//! censused upstream in entity-meta-derivation, but the pipeline is
//! fail-closed everywhere — yields {thrown} with the byte-exact error
//! text. The refusal IS the outcome, measured like any other contract.
//!
//! Input transport is ext-json: integers arrive as BigInt and numeric
//! facts are accepted in both numeric forms — the re-typing IS the
//! honest mirror of the reference JSON.parse boundary, never a divergence.

use primebrick_core::Value;
use primebrick_dal_pg::schema_diff::emit_patch_from_decls;

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "schema-ddl-generation-run" => {
            let decls: Vec<Value> = obj_get(input, "decls")
                .and_then(|v| v.as_array())
                .map(|a| a.to_vec())
                .unwrap_or_default();
            let outcome = match emit_patch_from_decls(&decls) {
                Ok(patch) => Value::object([("patch".to_string(), Value::string(patch))]),
                Err(err) => Value::object([("thrown".to_string(), Value::string(err.render()))]),
            };
            Ok(Value::object([
                ("k".to_string(), Value::string("schema-ddl-generation-outcome")),
                ("v".to_string(), outcome),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
