// ext-json.rs — thin ext-json adapter (plan §10.5): materialize tagged
// descriptors, delegate to the REAL implementation in primebrick-core,
// report outcomes verbatim. Zero judgment here — the exact mirror of the
// cs adapter shape. This file is BOTH the adapter source (compiled into
// the composite binary via #[path]) AND the runner's testee-file argument
// — adapter id derivation mirrors the cs lane.

use primebrick_core::{ext_json_parse, ext_json_stringify, BigInt, OrderedObject, Value};

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "ser" => {
            let wire = ext_json_stringify(&materialize(input)?, None);
            Ok(wire_descriptor(&wire))
        }
        "des" => {
            let wire = input
                .as_object()
                .and_then(|o| o.get("v"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| "des input is not a wire descriptor".to_string())?;
            match ext_json_parse(wire) {
                Ok(v) => Ok(describe(&v)),
                Err(e) => Err(format!("{e}")),
            }
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn wire_descriptor(wire: &str) -> Value {
    Value::object([
        ("k".to_string(), Value::string("wire")),
        ("v".to_string(), Value::string(wire)),
    ])
}

// Tagged descriptor → native value. `bigint` descriptors carry decimal
// digits as strings (the frozen golden format); insertion order of object
// descriptors IS the intended wire order — the transport parse preserves
// it, the tree object keeps it contractually.
fn materialize(desc: &Value) -> Result<Value, String> {
    let obj = desc
        .as_object()
        .ok_or_else(|| "descriptor is not an object".to_string())?;
    let k = obj
        .get("k")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "descriptor without k".to_string())?;
    let v = obj.get("v");
    match k {
        "bigint" => {
            let digits = v
                .and_then(|v| v.as_str())
                .ok_or_else(|| "bigint descriptor v is not a digit string".to_string())?;
            BigInt::parse_bytes(digits.as_bytes(), 10)
                .map(Value::BigInt)
                .ok_or_else(|| format!("bigint descriptor digits malformed: {digits}"))
        }
        // Transport parse types integer-looking numbers as BigInt — the
        // number descriptor contract is IEEE754 double, so both shapes
        // convert back to f64 (exact for every transport-carried value).
        "number" => match v {
            Some(Value::Number(n)) => Ok(Value::Number(*n)),
            Some(Value::BigInt(b)) => {
                let f: f64 = b
                    .to_string()
                    .parse()
                    .map_err(|_| "number descriptor bigint not finite as f64".to_string())?;
                Ok(Value::Number(f))
            }
            _ => Err("number descriptor v is not numeric".to_string()),
        },
        "string" => v
            .and_then(|v| v.as_str())
            .map(|s| Value::string(s))
            .ok_or_else(|| "string descriptor v is not a string".to_string()),
        "bool" => v
            .and_then(|v| v.as_bool())
            .map(Value::Bool)
            .ok_or_else(|| "bool descriptor v is not a bool".to_string()),
        "null" => Ok(Value::Null),
        "array" => {
            let mut out = Vec::new();
            if let Some(Value::Array(items)) = v {
                for item in items {
                    out.push(materialize(item)?);
                }
            }
            Ok(Value::Array(out))
        }
        "object" => {
            let mut out = OrderedObject::new();
            if let Some(Value::Object(entries)) = v {
                for (key, item) in entries.iter() {
                    out.insert(key, materialize(item)?);
                }
            }
            Ok(Value::Object(out))
        }
        other => Err(format!("unknown descriptor kind: {other}")),
    }
}

// Native value → tagged descriptor. The tree discriminates natively:
// BigInt is the bigint analog, f64 the number analog — no marker-class
// ceremony (the exact mirror of the cs adapter shape).
fn describe(value: &Value) -> Value {
    match value {
        Value::Null => Value::object([("k".to_string(), Value::string("null"))]),
        Value::Bool(b) => Value::object([
            ("k".to_string(), Value::string("bool")),
            ("v".to_string(), Value::Bool(*b)),
        ]),
        Value::BigInt(bi) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(bi.to_string())),
        ]),
        Value::Number(n) => Value::object([
            ("k".to_string(), Value::string("number")),
            ("v".to_string(), Value::Number(*n)),
        ]),
        Value::Str(s) => Value::object([
            ("k".to_string(), Value::string("string")),
            ("v".to_string(), Value::string(s)),
        ]),
        Value::Array(items) => Value::object([
            ("k".to_string(), Value::string("array")),
            ("v".to_string(), Value::Array(items.iter().map(describe).collect())),
        ]),
        Value::Object(obj) => {
            let mut entries = OrderedObject::new();
            for (key, item) in obj.iter() {
                entries.insert(key, describe(item));
            }
            Value::object([
                ("k".to_string(), Value::string("object")),
                ("v".to_string(), Value::Object(entries)),
            ])
        }
        // Semantic kinds never arise on the ext-json surface — the wire
        // parse produces base kinds only by contract. The arm exists for
        // enum totality: if one ever appears, its wire shape IS the
        // degradation (D-RS8) — degrade, then describe.
        Value::Decimal(_) | Value::Instant(_) | Value::Bytes(_) | Value::Vector(_) => {
            describe(&value.to_wire())
        }
    }
}
