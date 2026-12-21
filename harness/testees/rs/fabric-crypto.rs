// fabric-crypto.rs — thin fabric-crypto adapter (plan §10.6): decode the
// harness inputs, delegate to the REAL implementation in primebrick-core,
// report outcomes verbatim. Zero judgment here — the exact mirror of the
// cs adapter shape:
//  - derive exercises the converted derive_message_key directly;
//  - seal is harness instrumentation (fixed iv never exists in the product
//    API) — composed from crate primitives plus the converted ext-json
//    wire assembly, exactly like the cs adapter composes NativeCrypto;
//  - open exercises the converted open_envelope end-to-end.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::aes::cipher::consts::U12;
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use primebrick_core::{
    MessageEnvelope, Value, derive_message_key, ext_json_parse, ext_json_stringify, open_envelope,
};

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "derive" => {
            let obj = input.as_object().ok_or_else(|| "derive input is not an object".to_string())?;
            let part_a = obj
                .get("partA")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "partA missing".to_string())?;
            let part_b = obj
                .get("partB")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "partB missing".to_string())?;
            let generation = numeric(obj.get("generation")).ok_or_else(|| "generation missing".to_string())?;
            let key = derive_message_key(part_a, part_b, generation);
            Ok(Value::object([
                ("k".to_string(), Value::string("hex")),
                ("v".to_string(), Value::string(hex::encode(key))),
            ]))
        }
        "seal" => {
            let obj = input.as_object().ok_or_else(|| "seal input is not an object".to_string())?;
            let key = hex::decode(str_of(obj, "key_hex")?).map_err(|e| format!("key_hex undecodable: {e}"))?;
            let iv = hex::decode(str_of(obj, "iv_hex")?).map_err(|e| format!("iv_hex undecodable: {e}"))?;
            let generation = numeric(obj.get("generation")).ok_or_else(|| "generation missing".to_string())?;
            let plaintext = str_of(obj, "plaintext")?;
            let sealed = seal_fixed_iv(&key, &iv, plaintext.as_bytes())?;
            let wire = ext_json_stringify(
                &Value::object([
                    ("enc".to_string(), Value::bigint(1i64)),
                    ("gen".to_string(), Value::bigint(generation)),
                    ("iv".to_string(), Value::string(URL_SAFE_NO_PAD.encode(&iv))),
                    ("data".to_string(), Value::string(URL_SAFE_NO_PAD.encode(&sealed))),
                ]),
                None,
            );
            Ok(Value::object([
                ("k".to_string(), Value::string("wire")),
                ("v".to_string(), Value::string(wire)),
            ]))
        }
        "open" => {
            let obj = input.as_object().ok_or_else(|| "open input is not an object".to_string())?;
            let wire = str_of(obj, "wire")?;
            let parsed = ext_json_parse(wire).map_err(|e| format!("wire does not parse: {e}"))?;
            let tree = parsed.as_object().ok_or_else(|| "wire is not an object".to_string())?;
            let envelope = MessageEnvelope {
                enc: numeric(tree.get("enc")).ok_or_else(|| "enc missing".to_string())?,
                r#gen: numeric(tree.get("gen")).ok_or_else(|| "gen missing".to_string())?,
                iv: tree.get("iv").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                data: tree.get("data").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            };
            let mut keys: Vec<(i64, Vec<u8>)> = Vec::new();
            if let Some(Value::Object(keys_obj)) = obj.get("keys") {
                for (gen_str, hexv) in keys_obj.iter() {
                    if let (Ok(gen_id), Some(hexs)) = (gen_str.parse::<i64>(), hexv.as_str()) {
                        if let Ok(k) = hex::decode(hexs) {
                            keys.push((gen_id, k));
                        }
                    }
                }
            }
            let resolver = |generation: i64| -> Option<Vec<u8>> {
                keys.iter().find(|(g, _)| *g == generation).map(|(_, k)| k.clone())
            };
            let opened = open_envelope(&envelope, resolver).map_err(|e| format!("{e}"))?;
            let frame = Value::object([
                ("p".to_string(), opened.payload),
                (
                    "h".to_string(),
                    Value::object(
                        opened
                            .headers
                            .iter()
                            .map(|(k, v)| (k.clone(), Value::string(v)))
                            .collect::<Vec<_>>(),
                    ),
                ),
            ]);
            Ok(Value::object([
                ("k".to_string(), Value::string("wire")),
                ("v".to_string(), Value::string(ext_json_stringify(&frame, None))),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

/// Harness instrumentation — fixed-iv AES-256-GCM. Never product surface:
/// the product API draws a fresh random nonce internally; the fixed iv
/// exists only so the wire bytes can be compared exactly against the
/// golden vectors.
fn seal_fixed_iv(key: &[u8], iv: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("bad key: {e}"))?;
    let iv12: [u8; 12] = iv.try_into().map_err(|_| "iv is not 12 bytes".to_string())?;
    let nonce = Nonce::<U12>::from(iv12);
    cipher
        .encrypt(&nonce, plaintext)
        .map_err(|e| format!("seal failed: {e}"))
}

fn str_of<'a>(obj: &'a primebrick_core::OrderedObject, key: &str) -> Result<&'a str, String> {
    obj.get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("{key} missing or not a string"))
}

/// Numeric coercion at the harness seam — the protocol parse materializes
/// integers as BigInt; generations are small counters in the i64 domain.
fn numeric(v: Option<&Value>) -> Option<i64> {
    match v {
        Some(Value::BigInt(b)) => i64::try_from(b).ok(),
        Some(Value::Number(n)) if n.fract() == 0.0 => Some(*n as i64),
        _ => None,
    }
}
