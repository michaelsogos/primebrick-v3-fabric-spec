//! logger-format rust testee — thin adapter over the sdk-rs/core-rs format
//! machinery. Color is a construction parameter in rust (the module-load
//! detection constant of the TS/py references is their runtime artifact,
//! never the measured surface) — the adapter passes the case flag directly.
//!
//! The timestamp is generated here and then masked with the stable `<ts>`
//! placeholder exactly like the TS/py testees — the adapter knows the exact
//! string it generated, so the mask is an exact replacement, never a regex.

use primebrick_core::{OrderedObject, Value, instant_iso_millis};
use primebrick_core::OffsetDateTime;

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if let Value::Object(o) = v {
        o.get(key)
    } else {
        None
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    if op != "logger-format-run" {
        return Err(format!("unknown op '{op}'"));
    }

    let layer = obj_get(input, "layer").and_then(|v| v.as_str()).unwrap_or("host").to_string();
    let level = obj_get(input, "level").and_then(|v| v.as_str()).unwrap_or("info").to_string();
    let msg = obj_get(input, "msg").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let color = matches!(obj_get(input, "color"), Some(Value::Bool(true)));

    // meta/tags assembly — the exact worker logic of the reference fixture:
    // tags join the meta object when both exist; a tags-only case becomes
    // meta = {tags}; otherwise the meta passes through untouched.
    let base_meta = obj_get(input, "meta").cloned().filter(|v| !matches!(v, Value::Null));
    let tags = obj_get(input, "tags").cloned().filter(|v| !matches!(v, Value::Null));
    let meta: Option<Value> = match (base_meta, tags) {
        (Some(Value::Object(mut o)), Some(t)) => {
            o.insert("tags", t);
            Some(Value::Object(o))
        }
        (Some(m), _) => Some(m),
        (None, Some(t)) => {
            let mut o = OrderedObject::new();
            o.insert("tags", t);
            Some(Value::Object(o))
        }
        (None, None) => None,
    };

    // the line timestamp — ISO-8601 UTC millis, the exact shape the golden
    // mask expects; masked below with the precise string, never a pattern.
    let now = OffsetDateTime::now_utc();
    let ts = instant_iso_millis(&now);

    let raw_line = if layer == "floor" {
        let mut line = primebrick_core::logger_format::format_floor_line(
            &level,
            &msg,
            meta.as_ref(),
            "logfixture",
            Some("1.0.0"),
            color,
            &ts,
        );
        // the console sink owns the trailing newline in the reference — the
        // capture contract of the worker appends it; mirror byte-exact.
        line.push('\n');
        line
    } else {
        primebrick_sdk::logger::format_host_line(
            &level,
            &msg,
            meta.as_ref(),
            "logfixture",
            Some("1.0.0"),
            color,
            &ts,
        )
    };

    let masked = raw_line.replace(&ts, "<ts>");
    let mut v = OrderedObject::new();
    v.insert("line", Value::string(masked));
    Ok(Value::object([
        ("k".to_string(), Value::string("logger-format-outcome")),
        ("v".to_string(), Value::Object(v)),
    ]))
}
