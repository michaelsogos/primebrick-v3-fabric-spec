// fle-mesh-crypto.rs — thin mesh-custody adapter (RS-W53 L2): decode the
// harness inputs, delegate to the REAL implementation in primebrick-sdk
// (kms_mesh), report outcomes verbatim. Zero judgment here — the interop
// condemnation lives harness-side (the REAL TS InternalKmsProvider is the
// oracle for wrap outputs; unwrap_frozen carries REAL TS wrapped blobs).
// Error reporting mirrors the contractual taxonomy: failures surface the
// class name verbatim because the golden neg vectors carry those names as
// the byte contract.

use primebrick_core::Value;
use primebrick_sdk::kms_mesh::{InternalKmsProvider, MeshRootStore, decode_mesh_window};

fn build_store(input: &primebrick_core::OrderedObject) -> Result<(MeshRootStore, bool), String> {
    let mut store = MeshRootStore::new();
    if let Some(Value::Object(roots)) = input.get("roots") {
        for (generation_key, hex_value) in roots.iter() {
            let generation: i64 = generation_key
                .parse()
                .map_err(|_| format!("roots key {generation_key} is not a generation number"))?;
            let hexs = hex_value
                .as_str()
                .ok_or_else(|| "root material is not hex text".to_string())?;
            let material = hex::decode(hexs).map_err(|e| format!("root material undecodable: {e}"))?;
            store.adopt_root(generation, &material);
        }
    }
    let sealed = matches!(input.get("sealed"), Some(Value::Bool(true)));
    if sealed {
        store.mark_anchor_sealed();
    }
    Ok((store, sealed))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    let obj = input
        .as_object()
        .ok_or_else(|| "input is not an object".to_string())?;
    match op {
        "wrap" => {
            let (store, _sealed) = build_store(obj)?;
            let plaintext_hex = obj
                .get("plaintext_hex")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "plaintext_hex missing".to_string())?;
            let plaintext =
                hex::decode(plaintext_hex).map_err(|e| format!("plaintext_hex undecodable: {e}"))?;
            let provider = InternalKmsProvider::new(&store);
            let wrapped = provider
                .wrap(&plaintext)
                .map_err(|e| format!("{}: {e}", e.class_name()))?;
            Ok(Value::object([
                ("k".to_string(), Value::string("wire")),
                ("v".to_string(), Value::string(wrapped)),
            ]))
        }
        "unwrap" => {
            let (store, _sealed) = build_store(obj)?;
            let wrapped = obj
                .get("wrapped")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "wrapped missing".to_string())?;
            let provider = InternalKmsProvider::new(&store);
            let plaintext = provider
                .unwrap(wrapped)
                .map_err(|e| format!("{}: {e}", e.class_name()))?;
            Ok(Value::object([
                ("k".to_string(), Value::string("hex")),
                ("v".to_string(), Value::string(hex::encode(plaintext))),
            ]))
        }
        "decode_window" => {
            let wire = obj
                .get("wire")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "wire missing".to_string())?;
            let window = decode_mesh_window(wire).map_err(|e| format!("{}: {e}", e.class_name()))?;
            let roots: Vec<(String, Value)> = window
                .iter()
                .map(|(generation, material)| {
                    (generation.to_string(), Value::string(hex::encode(material)))
                })
                .collect();
            let current = window.iter().map(|(g, _)| *g).max().unwrap_or(0);
            // the driver JSON.parses v — the window travels as a json TEXT
            // with a plain-number generation (mirror of the python testee
            // json.dumps shape), never a structured Value.
            let wire = primebrick_core::ext_json_stringify(
                &Value::object([
                    ("current_generation".to_string(), Value::Number(current as f64)),
                    ("roots".to_string(), Value::object(roots)),
                ]),
                None,
            );
            Ok(Value::object([
                ("k".to_string(), Value::string("window")),
                ("v".to_string(), Value::string(wire)),
            ]))
        }
        other => Err(format!("unknown op: {other}")),
    }
}
