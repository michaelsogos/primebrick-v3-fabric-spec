//! field-value-validation-testee (rust) — thin stdin/stdout adapter over the
//! REAL rust implementation under test (primebrick-core field_validation
//! check_entity_fields). Mirror of the python driver
//! (field-value-validation-testee.py) and the TS reference: inputs are the
//! language-neutral contract shape; the adapter materializes tagged
//! descriptors into native rust Values, delegates, reports outcomes
//! verbatim. Zero judgment here — the runner alone decides.
//!
//! Pure surface — validation is a pure function of meta × wire entity, no
//! database involved: deterministic by construction. The tz probe is REAL:
//! jiff with the bundled tzdb (already admitted in this workspace for the
//! export lane) — the same verdict python reaches through zoneinfo, zero
//! host dependence.

use primebrick_core::field_validation::check_entity_fields;
use primebrick_core::{BigInt, OrderedObject, Value};

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

/// Tagged descriptor -> native rust Value. bigint materializes as BigInt
/// (the arbitrary-precision wire integer); `number` materializes as f64
/// whatever the transport retyping did — the tag is the intent, exactly
/// like the python driver's float(v). Anything beyond this codec is the
/// implementation under test.
fn materialize(desc: &Value) -> Value {
    let Some(obj) = desc.as_object() else {
        return desc.clone();
    };
    let Some(Value::Str(k)) = obj.get("k") else {
        return desc.clone();
    };
    let v = obj.get("v").cloned().unwrap_or(Value::Null);
    match k.as_str() {
        "null" => Value::Null,
        "bigint" => {
            let text = match &v {
                Value::Str(s) => s.clone(),
                other => ext_json_number_text(other),
            };
            text.parse::<BigInt>()
                .map(Value::BigInt)
                .unwrap_or(Value::Null)
        }
        "number" => {
            let n = match &v {
                Value::Number(f) => *f,
                Value::BigInt(i) => i.to_string().parse::<f64>().unwrap_or(f64::NAN),
                Value::Str(s) => s.parse::<f64>().unwrap_or(f64::NAN),
                _ => f64::NAN,
            };
            Value::Number(n)
        }
        "string" => match &v {
            Value::Str(s) => Value::Str(s.clone()),
            _ => v,
        },
        "bool" => match &v {
            Value::Bool(b) => Value::Bool(*b),
            _ => v,
        },
        "array" => match &v {
            Value::Array(items) => Value::Array(items.iter().map(materialize).collect()),
            _ => v,
        },
        "object" => match &v {
            Value::Object(entries) => {
                let mut out = OrderedObject::new();
                for (key, sub) in entries.iter() {
                    out.insert(key.to_string(), materialize(sub));
                }
                Value::Object(out)
            }
            _ => v,
        },
        _ => desc.clone(),
    }
}

/// BigInt fallback text for a numeric descriptor carrier — the tagged form
/// transports bigint digits as a string by contract; anything else is
/// harness drift and the parse failure reports it.
fn ext_json_number_text(v: &Value) -> String {
    match v {
        Value::Number(f) => f.to_string(),
        Value::BigInt(i) => i.to_string(),
        _ => String::new(),
    }
}

/// The real IANA probe — jiff tzdb-bundle, the same verdict python reaches
/// through zoneinfo (the implementation under test stays zero-IO; the
/// probe injection seam is exactly what the port is designed for).
fn tz_valid(name: &str) -> bool {
    jiff::tz::TimeZone::get(name).is_ok()
}

fn execute_validate(input: &Value) -> Result<Value, String> {
    let entity_desc = obj_get(input, "entity").ok_or("missing input.entity")?;
    let entity = materialize(entity_desc);
    let entity_obj = entity
        .as_object()
        .ok_or("materialized input.entity is not an object")?;
    let existing_desc = obj_get(input, "existing");
    let existing_materialized = existing_desc.map(materialize);
    let existing_obj = existing_materialized.as_ref().and_then(Value::as_object);
    let partial = matches!(obj_get(input, "partial"), Some(Value::Bool(true)));
    let meta = obj_get(input, "meta").cloned().unwrap_or(Value::Null);

    let issues = check_entity_fields(&meta, entity_obj, partial, existing_obj, &tz_valid);
    let issues_wire: Vec<Value> = issues
        .iter()
        .map(primebrick_core::field_validation::FieldIssue::to_wire)
        .collect();
    Ok(Value::object([(
        "v".to_string(),
        Value::object([("issues".to_string(), Value::Array(issues_wire))]),
    )]))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "validate" => execute_validate(input),
        other => Err(format!("unknown op '{other}'")),
    }
}
