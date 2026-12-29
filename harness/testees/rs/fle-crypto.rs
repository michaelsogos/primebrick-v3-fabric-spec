// fle-crypto.rs — thin field-crypto adapter (RS-W53 L1): decode the harness
// inputs, delegate to the REAL implementation in primebrick-core
// (field_crypto), report outcomes verbatim. Zero judgment here — the
// interop condemnation lives harness-side (the REAL TS openFieldValue is
// the oracle for seal outputs; open_frozen carries REAL TS ciphertexts).
// Error reporting mirrors the contractual taxonomy: failures surface the
// class name verbatim (FieldCiphertextFormatError /
// FieldIntegrityViolationError) because the golden neg vectors carry those
// names as the byte contract.

use primebrick_core::Value;
use primebrick_core::field_crypto::{open_field_value, seal_field_value};

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    let obj = input
        .as_object()
        .ok_or_else(|| "input is not an object".to_string())?;
    let key_hex = obj
        .get("key_hex")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "key_hex missing".to_string())?;
    let dek = hex::decode(key_hex).map_err(|e| format!("key_hex undecodable: {e}"))?;
    match op {
        "seal" => {
            let subject = obj
                .get("subject")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "subject missing".to_string())?;
            let plaintext = obj
                .get("plaintext")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "plaintext missing".to_string())?;
            let wire = seal_field_value(&dek, subject, plaintext)
                .map_err(|e| format!("{}: {e}", e.class_name()))?;
            Ok(Value::object([
                ("k".to_string(), Value::string("wire")),
                ("v".to_string(), Value::string(wire)),
            ]))
        }
        "open" => {
            let wire = obj
                .get("wire")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "wire missing".to_string())?;
            let plaintext = open_field_value(&dek, wire)
                .map_err(|e| format!("{}: {e}", e.class_name()))?;
            Ok(Value::object([
                ("k".to_string(), Value::string("plaintext")),
                ("v".to_string(), Value::string(plaintext)),
            ]))
        }
        other => Err(format!("unknown op: {other}")),
    }
}
