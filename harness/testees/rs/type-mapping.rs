//! type-mapping conformance adapter — protocol translation only, zero
//! reimplementation. Every behavior measured here lives in the dal-rs
//! typemap shell (driver/hydrate/param planes) and the core-rs value model
//! (wire degradation); this file materializes the tagged descriptor tree
//! into typed values and describes results back, mirroring the cs adapter
//! shape-for-shape.

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use primebrick_core::{BigInt, OrderedObject, Value, instant_iso_millis};
use primebrick_dal_pg::typemap::{self, TypeMapError};
use primebrick_decimal::DecimalError;

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "type-map" => type_map(input),
        other => Err(format!("unknown op '{other}'")),
    }
}

fn type_map(input: &Value) -> Result<Value, String> {
    let Value::Object(req) = input else {
        return Err("type-map input must be an object".to_string());
    };
    let section = req
        .get("section")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let outcome = match section.as_str() {
        "driver" => {
            let oid = match req.get("oid") {
                Some(Value::BigInt(b)) => b.to_string().parse::<i64>().ok(),
                Some(Value::Number(n)) => Some(*n as i64),
                _ => None,
            };
            let wire = req.get("wire").and_then(|v| v.as_str()).unwrap_or("");
            let tz = req.get("tz").and_then(|v| v.as_str());
            typemap::driver_parse(oid, wire, tz).map_err(render_error)
        }
        "hydrate" => {
            let pg_type = req.get("pg_type").and_then(|v| v.as_str()).unwrap_or("");
            let value = materialize(req.get("input").unwrap_or(&Value::Null))?;
            typemap::hydrate(pg_type, &value).map_err(render_error)
        }
        "param" => {
            let pg_type = req.get("pg_type").and_then(|v| v.as_str()).unwrap_or("");
            let value = materialize(req.get("input").unwrap_or(&Value::Null))?;
            typemap::to_param(pg_type, &value).map_err(render_error)
        }
        "wire" => {
            let value = materialize(req.get("input").unwrap_or(&Value::Null))?;
            Ok(value.to_wire())
        }
        "neg" => {
            let text = req.get("input").and_then(|v| v.as_str()).unwrap_or("");
            match typemap::dec(text) {
                Ok(d) => Ok(Value::Decimal(d)),
                Err(e) => Err(render_decimal_error(&e)),
            }
        }
        other => return Err(format!("unknown section {other}")),
    };
    match outcome {
        Ok(value) => Ok(Value::object([
            ("k".to_string(), Value::string("type-value")),
            ("v".to_string(), describe(&value)),
        ])),
        Err(text) => Ok(Value::object([
            ("k".to_string(), Value::string("type-error")),
            ("v".to_string(), Value::string(text)),
        ])),
    }
}

/// The cs adapter renders `{TypeName}: {Message}` — the decimal error type
/// name is contractual vocabulary in the negatives, so it is rendered from
/// the error kind, never from the rust Display shape (which carries the
/// machine-readable code, a different contract).
fn render_error(e: TypeMapError) -> String {
    match e {
        TypeMapError::Decimal(d) => render_decimal_error(&d),
        TypeMapError::Shell(msg) => format!("TypeMapError: {msg}"),
    }
}

fn render_decimal_error(e: &DecimalError) -> String {
    format!("DecimalError: {}", e.message)
}

fn describe(value: &Value) -> Value {
    match value {
        Value::Null => Value::object([("k".to_string(), Value::string("null"))]),
        Value::Bool(b) => Value::object([
            ("k".to_string(), Value::string("bool")),
            ("v".to_string(), Value::Bool(*b)),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(instant_iso_millis(t))),
        ]),
        Value::Vector(v) => Value::object([
            ("k".to_string(), Value::string("vector")),
            (
                "v".to_string(),
                Value::Array(v.iter().map(|x| Value::Number(*x)).collect()),
            ),
        ]),
        Value::Bytes(bytes) => Value::object([
            ("k".to_string(), Value::string("bytea")),
            ("v".to_string(), Value::string(B64.encode(bytes))),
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
    }
}

fn materialize(node: &Value) -> Result<Value, String> {
    let Value::Object(desc) = node else {
        return Ok(Value::Null);
    };
    let k = desc.get("k").and_then(|v| v.as_str()).unwrap_or("null");
    let v = desc.get("v").cloned().unwrap_or(Value::Null);
    match k {
        "null" => Ok(Value::Null),
        "bigint" => {
            let s = v.as_str().unwrap_or("0");
            match BigInt::parse_bytes(s.as_bytes(), 10) {
                Some(b) => Ok(Value::BigInt(b)),
                None => Err(format!("bigint descriptor not integer digits: {s}")),
            }
        }
        // transport integers materialize as BigInt by the codec contract —
        // a tagged number descriptor accepts both shapes, coercing to f64.
        "number" => match &v {
            Value::Number(n) => Ok(Value::Number(*n)),
            Value::BigInt(b) => Ok(Value::Number(
                b.to_string().parse::<f64>().unwrap_or(f64::INFINITY),
            )),
            _ => Ok(Value::Number(0.0)),
        },
        "string" => Ok(Value::string(v.as_str().unwrap_or(""))),
        "bool" => Ok(Value::Bool(matches!(v, Value::Bool(true)))),
        "decimal" => {
            let s = v.as_str().unwrap_or("0");
            typemap::dec(s)
                .map(Value::Decimal)
                .map_err(|e| render_decimal_error(&e))
        }
        "instant" => {
            let s = v.as_str().unwrap_or("");
            typemap::parse_iso_instant(s)
                .map(Value::Instant)
                .map_err(render_error)
        }
        "vector" => {
            let mut items = Vec::new();
            if let Value::Array(arr) = &v {
                for item in arr {
                    items.push(match item {
                        Value::Number(n) => *n,
                        Value::BigInt(b) => {
                            b.to_string().parse::<f64>().unwrap_or(f64::INFINITY)
                        }
                        _ => 0.0,
                    });
                }
            }
            Ok(Value::Vector(items))
        }
        "bytea" => {
            let s = v.as_str().unwrap_or("");
            B64.decode(s)
                .map(Value::Bytes)
                .map_err(|e| format!("bytea descriptor not valid base64: {e}"))
        }
        "array" => {
            let mut out = Vec::new();
            if let Value::Array(arr) = &v {
                for item in arr {
                    out.push(materialize(item)?);
                }
            }
            Ok(Value::Array(out))
        }
        "object" => {
            let mut obj = OrderedObject::new();
            if let Value::Object(entries) = &v {
                for (key, item) in entries.iter() {
                    obj.insert(key, materialize(item)?);
                }
            }
            Ok(Value::Object(obj))
        }
        other => Err(format!("unknown descriptor kind: {other}")),
    }
}
