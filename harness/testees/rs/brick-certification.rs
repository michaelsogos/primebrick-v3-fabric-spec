//! brick-certification rs adapter — thin adapter over the REAL implementation
//! under test (primebrick_core certification algebra). Per harness/testee-protocol.md:
//! execute and report, never judge — the runner alone decides expectations.
//!
//! Ops: keypair-spki / artifact-hash / manifest-verify / pop-sign / pop-verify
//! / cert-sign / cert-verify / payload-proof-sign / payload-proof-verify —
//! mirroring the TS reference testee byte-equivalent output shapes. Verify ops
//! are boolean outcomes, never errors.

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use primebrick_core::{
    BigInt, Value, artifact_hash_of_manifest, ed25519_public_from_seed, sign_certificate,
    sign_enrollment_pop, sign_service_payload, spki_wrap_ed25519, verify_certificate_offline,
    verify_enrollment_pop, verify_manifest_signature, verify_service_payload_proof,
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

fn input_val<'a>(input: &'a Value, key: &str) -> Result<&'a Value, String> {
    input
        .as_object()
        .and_then(|o| o.get(key))
        .ok_or_else(|| format!("input missing '{key}'"))
}

fn input_str<'a>(input: &'a Value, key: &str) -> Result<&'a str, String> {
    input_val(input, key)?
        .as_str()
        .ok_or_else(|| format!("input '{key}' is not a string"))
}

/// Reconstruct the value from its vector encoding — bigint-tagged leaves
/// become BigInt values, everything else passes through recursively.
/// Mirrors the TS/python materialize exactly.
fn materialize(node: &Value) -> Value {
    match node {
        Value::Object(obj) => {
            if obj.len() == 2 {
                if let (Some(Value::Str(k)), Some(Value::Str(v))) = (obj.get("k"), obj.get("v")) {
                    if k == "bigint" {
                        if let Ok(n) = v.parse::<BigInt>() {
                            return Value::bigint(n);
                        }
                    }
                }
            }
            Value::object(obj.iter().map(|(k, child)| (k.to_string(), materialize(child))))
        }
        Value::Array(arr) => Value::Array(arr.iter().map(materialize).collect()),
        scalar => scalar.clone(),
    }
}

fn tagged_string(s: String) -> Value {
    Value::object([
        ("k".to_string(), Value::string("string")),
        ("v".to_string(), Value::string(s)),
    ])
}

fn tagged_bool(b: bool) -> Value {
    Value::object([
        ("k".to_string(), Value::string("bool")),
        ("v".to_string(), Value::Bool(b)),
    ])
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "keypair-spki" => {
            let seed = unhex(input_str(input, "seed_hex")?)?;
            let raw_pub = ed25519_public_from_seed(&seed).map_err(|e| e.to_string())?;
            let spki = spki_wrap_ed25519(&raw_pub);
            Ok(Value::object([
                ("k".to_string(), Value::string("object")),
                (
                    "v".to_string(),
                    Value::object([
                        (
                            "pub_raw_hex".to_string(),
                            Value::string(hex(&raw_pub)),
                        ),
                        (
                            "spki_base64".to_string(),
                            Value::string(B64.encode(spki)),
                        ),
                    ]),
                ),
            ]))
        }
        "artifact-hash" => {
            let manifest = materialize(input_val(input, "manifest")?);
            Ok(tagged_string(artifact_hash_of_manifest(&manifest)))
        }
        "manifest-verify" => {
            let manifest = materialize(input_val(input, "manifest")?);
            Ok(tagged_bool(verify_manifest_signature(&manifest)))
        }
        "pop-sign" => {
            let unsigned = materialize(input_val(input, "unsigned_request")?);
            let seed = unhex(input_str(input, "seed_hex")?)?;
            let sig = sign_enrollment_pop(&unsigned, &seed).map_err(|e| e.to_string())?;
            Ok(tagged_string(sig))
        }
        "pop-verify" => {
            let request = materialize(input_val(input, "request")?);
            Ok(tagged_bool(verify_enrollment_pop(&request)))
        }
        "cert-sign" => {
            let unsigned = materialize(input_val(input, "unsigned_cert")?);
            let seed = unhex(input_str(input, "kms_seed_hex")?)?;
            let sig = sign_certificate(&unsigned, &seed).map_err(|e| e.to_string())?;
            Ok(tagged_string(sig))
        }
        "cert-verify" => {
            let cert = materialize(input_val(input, "certificate")?);
            let kms_pub = unhex(input_str(input, "kms_pub_hex")?)?;
            Ok(tagged_bool(verify_certificate_offline(&cert, &kms_pub)))
        }
        "payload-proof-sign" => {
            let payload = materialize(input_val(input, "payload")?);
            let seed = unhex(input_str(input, "seed_hex")?)?;
            let sig = sign_service_payload(&payload, &seed).map_err(|e| e.to_string())?;
            Ok(tagged_string(sig))
        }
        "payload-proof-verify" => {
            let payload = materialize(input_val(input, "payload")?);
            let sig = input_str(input, "payload_signature")?;
            let cert = materialize(input_val(input, "certificate")?);
            Ok(tagged_bool(verify_service_payload_proof(&payload, sig, &cert)))
        }
        other => Err(format!("unknown op {other:?}")),
    }
}
