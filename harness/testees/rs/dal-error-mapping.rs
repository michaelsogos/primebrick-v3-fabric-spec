//! dal-error-mapping rust testee — thin adapter over the sdk-rs mapper port.
//! Inputs are data-shaped error facts exactly like the extraction authored
//! them; the adapter materializes the structural error object and reports
//! the mapper outcome. Zero judgment — the runner alone decides.
//!
//! Wire impedance honestly mirrored: the TS/py adapters parse the request
//! line with plain JSON semantics, so a native-object detail carries genuine
//! numbers at the mapper boundary. This composite parses with the ext-json
//! codec (dogfooding contract), where every integer arrives as bigint. The
//! adapter therefore retypes the object-detail payload back to numbers for
//! safe-domain integers — exactly what JSON.parse produces at the reference
//! boundary. String details are NOT retyped: they pass through the mapper's
//! own ext-json parse, where integers stay bigint by contract — the frozen
//! asymmetry the golden measures.

use primebrick_core::{OrderedObject, Value};
use primebrick_sdk::dal_error_mapper::{DalErrorFact, map_dal_error};

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if let Value::Object(o) = v {
        o.get(key)
    } else {
        None
    }
}

/// JSON.parse semantics mirror: integers in the IEEE-754 safe domain become
/// plain numbers; everything else keeps its type. Out-of-domain integers stay
/// bigint — a boundary the census never exercises, documented honestly
/// (JSON.parse would produce an imprecise double there; the corruption is a
/// reference fact this adapter refuses to reproduce silently).
fn retype_json_numbers(v: &Value) -> Value {
    const SAFE_MAX: i64 = 9_007_199_254_740_991; // 2^53 - 1
    match v {
        Value::BigInt(b) => {
            let as_string = b.to_string();
            if let Ok(i) = as_string.parse::<i64>() {
                if i.abs() <= SAFE_MAX {
                    return Value::Number(i as f64);
                }
            }
            v.clone()
        }
        Value::Object(o) => {
            let mut out = OrderedObject::new();
            for (k, val) in o.iter() {
                out.insert(k, retype_json_numbers(val));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(retype_json_numbers).collect()),
        other => other.clone(),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    if op != "map" {
        return Err(format!("unknown op '{op}'"));
    }
    let error_input = obj_get(input, "error").cloned().unwrap_or(Value::Null);
    let instance = match obj_get(input, "instance") {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    };

    // non-error shapes — the reference returns null for anything that is not
    // an object (bare string, null): the unmapped negative family.
    let non_error = match obj_get(&error_input, "non_error") {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    };

    let outcome = if non_error.is_some() {
        Value::Null
    } else {
        let message = match obj_get(&error_input, "message") {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        };
        let code = match obj_get(&error_input, "code") {
            Some(Value::Str(s)) => Some(s.clone()),
            _ => None,
        };
        let detail = obj_get(&error_input, "detail").map(|d| {
            if matches!(d, Value::Object(_) | Value::Array(_)) {
                retype_json_numbers(d)
            } else {
                d.clone()
            }
        });
        let fact = DalErrorFact {
            message,
            code,
            detail,
        };
        match map_dal_error(&fact, instance.as_deref()) {
            None => Value::Null,
            Some(mapped) => {
                let mut out = OrderedObject::new();
                out.insert("status", Value::Number(mapped.status as f64));
                out.insert("body", mapped.body);
                Value::Object(out)
            }
        }
    };

    Ok(Value::object([
        ("k".to_string(), Value::string("outcome")),
        ("v".to_string(), outcome),
    ]))
}
