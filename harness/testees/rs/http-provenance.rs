//! http-provenance rust testee — thin adapter over the sdk-rs signing
//! machinery. Key material is fixture-fake (fabric-crypto doctrine), wired
//! through the same MessageKeySource hook the boot uses — generations 1 and
//! 2 so the rotation-window cases exist. Positive vectors were constructed
//! fixture-side with fixed iv and independent derivation: the implementation
//! opens/verifies those exact bytes, drift condemns itself.


use std::sync::{Arc, OnceLock};

use primebrick_core::{OrderedObject, Value, derive_message_key};
use primebrick_sdk::http_signing::{
    MessageKeySource, build_canonical, open_sensitive_headers, set_message_key_source,
    sign_internal_request, verify_internal_request,
};
use primebrick_sdk::nonce_cache::{is_nonce_replay, reset_nonce_cache_for_test};
use primebrick_sdk::nats_events::MESSAGE_KEY_PART_A;

const FIXTURE_PART_B_GEN1: &str = "FIXTURE-FAKE-parteB-http-provenance-gen1";
const FIXTURE_PART_B_GEN2: &str = "FIXTURE-FAKE-parteB-http-provenance-gen2";

struct FixtureKeySource {
    gen1: Vec<u8>,
    gen2: Vec<u8>,
}

impl MessageKeySource for FixtureKeySource {
    fn key_for_generation(&self, generation: i64) -> Option<Vec<u8>> {
        match generation {
            1 => Some(self.gen1.clone()),
            2 => Some(self.gen2.clone()),
            _ => None,
        }
    }
    fn current_key(&self) -> Option<(Vec<u8>, i64)> {
        Some((self.gen2.clone(), 2))
    }
}

fn fixture_source() -> FixtureKeySource {
    FixtureKeySource {
        gen1: derive_message_key(MESSAGE_KEY_PART_A, FIXTURE_PART_B_GEN1, 1).to_vec(),
        gen2: derive_message_key(MESSAGE_KEY_PART_A, FIXTURE_PART_B_GEN2, 2).to_vec(),
    }
}

fn ensure_wiring() {
    static WIRED: OnceLock<()> = OnceLock::new();
    WIRED.get_or_init(|| {
        set_message_key_source(Arc::new(fixture_source()));
    });
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if let Value::Object(o) = v {
        o.get(key)
    } else {
        None
    }
}

fn str_of(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    }
}

fn num_as_f64(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => Some(*n),
        Some(Value::BigInt(b)) => b.to_string().parse::<f64>().ok(),
        // the wire carries millisecond timestamps as strings — the fixture
        // converts with Number(...) exactly like this
        Some(Value::Str(s)) => s.parse::<f64>().ok(),
        _ => None,
    }
}

fn bigint_as_i64(v: Option<&Value>, default: i64) -> i64 {
    match v {
        Some(Value::BigInt(b)) => b.to_string().parse::<i64>().unwrap_or(default),
        Some(Value::Number(n)) => *n as i64,
        _ => default,
    }
}

fn bool_of(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true)))
}

fn object_to_ordered(v: Option<&Value>) -> OrderedObject {
    let mut out = OrderedObject::new();
    if let Some(Value::Object(o)) = v {
        for (k, val) in o.iter() {
            out.insert(k, val.clone());
        }
    }
    out
}

fn error_projection(e: &primebrick_sdk::http_signing::AuthSignError) -> (Value, Value) {
    (Value::string(e.message.clone()), Value::string(e.internal_code.clone()))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    if op != "http-provenance-run" {
        return Err(format!("unknown op '{op}'"));
    }
    ensure_wiring();

    let op_kind = str_of(obj_get(input, "op_kind")).unwrap_or_default();
    let outcome = match op_kind.as_str() {
        "canonical" => run_canonical(input),
        "sign" => run_sign(input),
        "verify" => run_verify(input),
        "open" => run_open(input),
        "nonce_memory" => run_nonce_memory(input),
        other => return Err(format!("unknown op_kind {other}")),
    };
    Ok(Value::object([
        ("k".to_string(), Value::string("http-provenance-outcome")),
        ("v".to_string(), outcome),
    ]))
}

fn run_canonical(input: &Value) -> Value {
    let method = str_of(obj_get(input, "method")).unwrap_or_else(|| "GET".to_string());
    let path = str_of(obj_get(input, "path")).unwrap_or_else(|| "/".to_string());
    let timestamp = str_of(obj_get(input, "timestamp")).unwrap_or_else(|| "0".to_string());
    let nonce = str_of(obj_get(input, "nonce")).unwrap_or_default();
    let body = str_of(obj_get(input, "body"));
    let sealed = str_of(obj_get(input, "sealed")).unwrap_or_default();
    let canonical = build_canonical(
        &method,
        &path,
        &timestamp,
        &nonce,
        body.as_deref().map(|b| b.as_bytes()),
        &sealed,
    );
    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("returned"));
    out.insert("canonical", Value::string(canonical));
    Value::Object(out)
}

fn run_sign(input: &Value) -> Value {
    let service = str_of(obj_get(input, "service")).unwrap_or_else(|| "spec".to_string());
    let method = str_of(obj_get(input, "method")).unwrap_or_else(|| "GET".to_string());
    let path = str_of(obj_get(input, "path")).unwrap_or_else(|| "/".to_string());
    let body = str_of(obj_get(input, "body"));
    let nonce = str_of(obj_get(input, "nonce"));
    let timestamp = num_as_f64(obj_get(input, "timestamp"));
    let drop_keys = bool_of(obj_get(input, "drop_keys"));

    // sensitive headers input — insertion order is contract: it survives
    // through the sealed plaintext into the opened projection
    let mut sensitive: Vec<(String, String)> = Vec::new();
    if let Some(Value::Object(o)) = obj_get(input, "sensitive_headers") {
        for (k, v) in o.iter() {
            if let Value::Str(s) = v {
                sensitive.push((k.to_string(), s.clone()));
            }
        }
    }
    let has_sensitive = !sensitive.is_empty();

    // drop_keys — the fail-closed path: clear the source, sign, restore.
    // The static hook has no clear API by design (boot never unwires); the
    // adapter re-wires an empty source for the duration of the case.
    if drop_keys {
        struct EmptySource;
        impl MessageKeySource for EmptySource {
            fn key_for_generation(&self, _generation: i64) -> Option<Vec<u8>> {
                None
            }
            fn current_key(&self) -> Option<(Vec<u8>, i64)> {
                None
            }
        }
        set_message_key_source(Arc::new(EmptySource));
    }

    let result = sign_internal_request(
        &service,
        &method,
        &path,
        body.as_deref().map(|b| b.as_bytes()),
        if has_sensitive { Some(&sensitive) } else { None },
        nonce.as_deref(),
        timestamp,
    );

    if drop_keys {
        set_message_key_source(Arc::new(fixture_source()));
    }

    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("returned"));
    match result {
        Err(e) => {
            let (err, code) = error_projection(&e);
            out.insert("error", err);
            out.insert("error_code", code);
        }
        Ok(headers) => {
            if !has_sensitive {
                let mut obj = OrderedObject::new();
                for (k, v) in &headers {
                    obj.insert(k, Value::string(v));
                }
                out.insert("headers", Value::Object(obj));
            } else {
                // volatile surface (random iv) — behavioral projection only:
                // shape facts + the roundtrip through the real verifier.
                let get = |name: &str| {
                    headers
                        .iter()
                        .find(|(k, _)| k == name)
                        .map(|(_, v)| v.clone())
                };
                let mut structural = OrderedObject::new();
                structural.insert("service", str_or_null(get("x-pb-service")));
                structural.insert("keygen", str_or_null(get("x-pb-keygen")));
                structural.insert("timestamp", str_or_null(get("x-pb-timestamp")));
                structural.insert("nonce", str_or_null(get("x-pb-nonce")));
                structural.insert(
                    "signature_length",
                    Value::Number(get("x-pb-signature").map(|s| s.len() as f64).unwrap_or(0.0)),
                );
                structural.insert(
                    "sealed_present",
                    Value::Bool(get("x-pb-sealed").map(|s| s.contains('.')).unwrap_or(false)),
                );
                out.insert("structural", Value::Object(structural));

                let now = timestamp.unwrap_or(0.0);
                let roundtrip = match verify_internal_request(
                    &method,
                    &path,
                    body.as_deref().map(|b| b.as_bytes()),
                    |name| get(name),
                    |_service, _nonce| false,
                    now,
                ) {
                    Ok(v) => {
                        let mut rt = OrderedObject::new();
                        rt.insert("service", Value::string(v.service));
                        let mut sh = OrderedObject::new();
                        for (k, val) in v.sensitive_headers {
                            sh.insert(&k, Value::string(val));
                        }
                        rt.insert("sensitive_headers", Value::Object(sh));
                        Value::Object(rt)
                    }
                    Err(e) => {
                        let mut rt = OrderedObject::new();
                        rt.insert("verify_error", Value::string(e.message));
                        Value::Object(rt)
                    }
                };
                out.insert("roundtrip", roundtrip);
            }
        }
    }
    Value::Object(out)
}

fn str_or_null(v: Option<String>) -> Value {
    match v {
        Some(s) => Value::string(s),
        None => Value::Null,
    }
}

fn run_verify(input: &Value) -> Value {
    reset_nonce_cache_for_test();
    let method = str_of(obj_get(input, "method")).unwrap_or_else(|| "GET".to_string());
    let path = str_of(obj_get(input, "path")).unwrap_or_else(|| "/".to_string());
    let body = str_of(obj_get(input, "body"));
    let now = num_as_f64(obj_get(input, "now")).unwrap_or(0.0);
    let nonce_replay = bool_of(obj_get(input, "nonce_replay"));

    let headers_obj = object_to_ordered(obj_get(input, "headers"));
    let get_header = |name: &str| match headers_obj.get(name) {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    };

    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("returned"));
    match verify_internal_request(
        &method,
        &path,
        body.as_deref().map(|b| b.as_bytes()),
        get_header,
        move |_service, _nonce| nonce_replay,
        now,
    ) {
        Ok(v) => {
            out.insert("service", Value::string(v.service));
            let mut sh = OrderedObject::new();
            for (k, val) in v.sensitive_headers {
                sh.insert(&k, Value::string(val));
            }
            out.insert("sensitive_headers", Value::Object(sh));
            out.insert("error", Value::Null);
            out.insert("error_code", Value::Null);
        }
        Err(e) => {
            out.insert("service", Value::Null);
            out.insert("sensitive_headers", Value::Null);
            let (err, code) = error_projection(&e);
            out.insert("error", err);
            out.insert("error_code", code);
        }
    }
    Value::Object(out)
}

fn run_open(input: &Value) -> Value {
    let blob = str_of(obj_get(input, "blob")).unwrap_or_default();
    let generation = bigint_as_i64(obj_get(input, "generation"), 2);
    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("returned"));
    match open_sensitive_headers(&blob, generation) {
        Ok(headers) => {
            let mut obj = OrderedObject::new();
            for (k, v) in headers {
                obj.insert(&k, Value::string(v));
            }
            out.insert("headers", Value::Object(obj));
            out.insert("error", Value::Null);
            out.insert("error_code", Value::Null);
        }
        Err(e) => {
            out.insert("headers", Value::Null);
            let (err, code) = error_projection(&e);
            out.insert("error", err);
            out.insert("error_code", code);
        }
    }
    Value::Object(out)
}

fn run_nonce_memory(input: &Value) -> Value {
    reset_nonce_cache_for_test();
    let service = str_of(obj_get(input, "service")).unwrap_or_else(|| "spec".to_string());
    let nonce = str_of(obj_get(input, "nonce")).unwrap_or_else(|| "n".to_string());
    let calls = bigint_as_i64(obj_get(input, "calls"), 2);
    let mut results = Vec::new();
    for _ in 0..calls {
        results.push(Value::Bool(is_nonce_replay(&service, &nonce)));
    }
    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("returned"));
    out.insert("results", Value::Array(results));
    Value::Object(out)
}
