//! canonical-json rs adapter — thin adapter over the REAL implementation
//! under test (primebrick_core::canonical_json). Per harness/testee-protocol.md:
//! execute and report, never judge — byte-exact comparison stays in the runner.
//!
//! Op: canonicalize — input is the encoded JSON tree (bigint leaves tagged
//! {"k":"bigint","v":"<digits>"}, float leaves tagged {"k":"float","v":"<decimal>"}).
//! The rust Value model already materializes integer-valued numerics as BigInt
//! arbitrary precision — integer-type-agnostic by construction, the coherence
//! the contract pins is free. Output: {"k":"string","v":<canonical>}.

use primebrick_core::{canonical_json, BigInt, Value};

fn materialize(node: &Value) -> Result<Value, String> {
    match node {
        Value::Object(obj) => {
            if obj.len() == 2 {
                if let (Some(Value::Str(k)), Some(Value::Str(v))) = (obj.get("k"), obj.get("v")) {
                    match k.as_str() {
                        "bigint" => {
                            let n: BigInt = v
                                .parse()
                                .map_err(|e| format!("bigint tag materialization failed: {e}"))?;
                            return Ok(Value::bigint(n));
                        }
                        "float" => {
                            let n: f64 = v
                                .parse()
                                .map_err(|e| format!("float tag materialization failed: {e}"))?;
                            return Ok(Value::Number(n));
                        }
                        _ => {}
                    }
                }
            }
            let mut entries = Vec::new();
            for (k, child) in obj.iter() {
                entries.push((k.to_string(), materialize(child)?));
            }
            Ok(Value::object(entries))
        }
        Value::Array(arr) => {
            let mut out = Vec::new();
            for child in arr {
                out.push(materialize(child)?);
            }
            Ok(Value::Array(out))
        }
        scalar => Ok(scalar.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "canonicalize" => {
            let tree = input
                .as_object()
                .and_then(|o| o.get("value"))
                .ok_or("canonicalize input missing 'value'")?;
            let value = materialize(tree)?;
            let canonical = canonical_json(&value);
            Ok(Value::object([(
                "k".to_string(),
                Value::string("string"),
            ),
            (
                "v".to_string(),
                Value::string(canonical),
            )]))
        }
        other => Err(format!("unknown op {other:?}")),
    }
}
