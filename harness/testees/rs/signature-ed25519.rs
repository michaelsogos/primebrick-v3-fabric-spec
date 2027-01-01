//! signature-ed25519 rs adapter — thin adapter over the REAL implementation
//! under test (primebrick_core ed25519 shell). Per harness/testee-protocol.md:
//! execute and report, never judge — the runner alone decides expectations.
//!
//! Ops: derive-public / sign / verify / fingerprint — hex transport, mirroring
//! the TS reference testee byte-equivalent output shapes. Verify mismatches
//! are boolean false outcomes, never errors — the error channel is reserved
//! for malformed input lengths and carries the stable machine codes.

use primebrick_core::Value;
use primebrick_core::{
    ed25519_fingerprint_hex, ed25519_public_from_seed, ed25519_sign, ed25519_verify,
};

fn unhex(h: &str) -> Result<Vec<u8>, String> {
    if h.len() % 2 != 0 {
        return Err("hex input has odd length".to_string());
    }
    (0..h.len() / 2)
        .map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).map_err(|e| e.to_string()))
        .collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn input_str<'a>(input: &'a Value, key: &str) -> Result<&'a str, String> {
    input
        .as_object()
        .and_then(|o| o.get(key))
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("input missing '{key}'"))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "derive-public" => {
            let seed = unhex(input_str(input, "seed_hex")?)?;
            let pub_key = ed25519_public_from_seed(&seed).map_err(|e| e.to_string())?;
            Ok(Value::object([
                ("k".to_string(), Value::string("hex")),
                ("v".to_string(), Value::string(hex(&pub_key))),
            ]))
        }
        "sign" => {
            let seed = unhex(input_str(input, "seed_hex")?)?;
            let message = unhex(input_str(input, "message_hex")?)?;
            let sig = ed25519_sign(&seed, &message).map_err(|e| e.to_string())?;
            Ok(Value::object([
                ("k".to_string(), Value::string("hex")),
                ("v".to_string(), Value::string(hex(&sig))),
            ]))
        }
        "verify" => {
            let pub_key = unhex(input_str(input, "pub_hex")?)?;
            let message = unhex(input_str(input, "message_hex")?)?;
            let sig = unhex(input_str(input, "sig_hex")?)?;
            let ok = ed25519_verify(&pub_key, &message, &sig).map_err(|e| e.to_string())?;
            Ok(Value::object([
                ("k".to_string(), Value::string("bool")),
                ("v".to_string(), Value::Bool(ok)),
            ]))
        }
        "fingerprint" => {
            let pub_key = unhex(input_str(input, "pub_hex")?)?;
            let fp = ed25519_fingerprint_hex(&pub_key).map_err(|e| e.to_string())?;
            Ok(Value::object([
                ("k".to_string(), Value::string("string")),
                ("v".to_string(), Value::string(fp)),
            ]))
        }
        other => Err(format!("unknown op {other:?}")),
    }
}
