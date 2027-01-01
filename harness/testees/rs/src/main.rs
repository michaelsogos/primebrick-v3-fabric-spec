//! Composite conformance testee (plan §10.5) — harness tooling, never
//! shipped. Reads the JSON-lines batch protocol on stdin, dispatches each
//! request to the adapter named by argv[1], writes response lines on
//! stdout. Zero judgment: the runner alone decides what is expected.
//!
//! Protocol transport is carried by the ext-json codec under test itself —
//! dogfooding, zero exemptions: transport descriptor integers live inside
//! the safe domain by contract, so parse-time retyping can never corrupt
//! the protocol. Responses serialize through the same codec — compact,
//! insertion-ordered.
//!
//! Panic discipline: a panic inside an adapter is caught per-request and
//! reported as the error text — the batch must survive to report every
//! case (a dead testee degrades the remaining cases into protocol garbage,
//! which is strictly less information). The process still exits 0 after
//! stdin closes, whatever happened case-wise — protocol contract.

use std::io::{BufRead, Write};

use primebrick_core::{ext_json_parse, ext_json_stringify, Value};

#[path = "../ext-json.rs"]
mod ext_json_adapter;
#[path = "../fabric-crypto.rs"]
mod fabric_crypto_adapter;
#[path = "../fle-crypto.rs"]
mod fle_crypto_adapter;
#[path = "../fle-mesh-crypto.rs"]
mod fle_mesh_crypto_adapter;
#[path = "../fle-erasure.rs"]
mod fle_erasure_adapter;
#[path = "../fle-query-plane.rs"]
mod fle_query_plane_adapter;
#[path = "../http-crud.rs"]
mod http_crud_adapter;
#[path = "../type-mapping.rs"]
mod type_mapping_adapter;

#[path = "../entity-authoring-parity.rs"]
mod entity_authoring_parity_adapter;

#[path = "../sql.rs"]
mod sql_adapter;

#[path = "../migrations.rs"]
mod migrations_adapter;

#[path = "../write-path.rs"]
mod write_path_adapter;

#[path = "../write-modes.rs"]
mod write_modes_adapter;

#[path = "../ref-display.rs"]
mod ref_display_adapter;

#[path = "../iana-pair.rs"]
mod iana_pair_adapter;

#[path = "../sequence.rs"]
mod sequence_adapter;
#[path = "../cache.rs"]
mod cache_adapter;

#[path = "../read-path.rs"]
mod read_path_adapter;

#[path = "../events.rs"]
mod events_adapter;

#[path = "../schema-domain.rs"]
mod schema_domain_adapter;

#[path = "../schema-ddl-generation.rs"]
mod schema_ddl_generation_adapter;

#[path = "../schema-diff-evolution.rs"]
mod schema_diff_evolution_adapter;

#[path = "../service-lifecycle.rs"]
mod service_lifecycle_adapter;

#[path = "../entity-meta.rs"]
mod entity_meta_adapter;

#[path = "../config-resolution.rs"]
mod config_resolution_adapter;

#[path = "../auth-gateway-identity.rs"]
mod auth_gateway_identity_adapter;

#[path = "../http-server-boot.rs"]
mod http_server_boot_adapter;

#[path = "../rpc-route-dispatch.rs"]
mod rpc_route_dispatch_adapter;

#[path = "../route-auth-rbac.rs"]
mod route_auth_rbac_adapter;

#[path = "../route-apikey-auth.rs"]
mod route_apikey_auth_adapter;

#[path = "../route-mfa-stepup.rs"]
mod route_mfa_stepup_adapter;

#[path = "../route-sse-stream.rs"]
mod route_sse_stream_adapter;

#[path = "../route-traffic-enforcement.rs"]
mod route_traffic_enforcement_adapter;

#[path = "../entity-crud-core.rs"]
mod entity_crud_core_adapter;
#[path = "../entity-extended-ops.rs"]
mod entity_extended_ops_adapter;
#[path = "../entity-list-composition.rs"]
mod entity_list_composition_adapter;
#[path = "../entity-meta-merge.rs"]
mod entity_meta_merge_adapter;
#[path = "../nav-derivation.rs"]
mod nav_derivation_adapter;
#[path = "../entity-export-engine.rs"]
mod entity_export_engine_adapter;
#[path = "../service-routes-composition.rs"]
mod service_routes_composition_adapter;
#[path = "../microservice-boot-env.rs"]
mod microservice_boot_env_adapter;
#[path = "../message-key-provider.rs"]
mod message_key_provider_adapter;
#[path = "../secret-vault-reader.rs"]
mod secret_vault_reader_adapter;
#[path = "../boot-orchestration.rs"]
mod boot_orchestration_adapter;
#[path = "../boot-entry-mode.rs"]
mod boot_entry_mode;
#[path = "../logger-format.rs"]
mod logger_format_adapter;
#[path = "../http-provenance.rs"]
mod http_provenance_adapter;
#[path = "../dal-error-mapping.rs"]
mod dal_error_mapping_adapter;
#[path = "../entity-meta-derivation.rs"]
mod entity_meta_derivation_adapter;
#[path = "../field-value-validation.rs"]
mod field_value_validation_adapter;
#[path = "../canonical-json.rs"]
mod canonical_json_adapter;
#[path = "../signature-ed25519.rs"]
mod signature_ed25519_adapter;
#[path = "../brick-certification.rs"]
mod brick_certification_adapter;

fn main() {
    let adapter = std::env::args().nth(1).unwrap_or_default();
    if adapter == "--boot-entry" {
        std::process::exit(boot_entry_mode::run());
    }
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let response = handle(&adapter, &line);
        let _ = out.write_all(response.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }
}

fn handle(adapter: &str, line: &str) -> String {
    // A malformed request envelope is a harness/testee bug — but the exit-0
    // contract holds: report it as the request's error outcome when the id
    // is recoverable, otherwise as the unidentifiable sentinel.
    let parsed = ext_json_parse(line);
    let (id, op, input) = match &parsed {
        Ok(Value::Object(req)) => {
            let id = req
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("unidentifiable")
                .to_string();
            let op = req
                .get("op")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let input = req.get("input").cloned().unwrap_or(Value::Null);
            (id, op, input)
        }
        _ => ("unidentifiable".to_string(), String::new(), Value::Null),
    };
    let outcome = if parsed.is_err() {
        Err(format!(
            "request envelope did not parse: {}",
            parsed.unwrap_err()
        ))
    } else {
        let op_ref = op.as_str();
        let input_ref = &input;
        std::panic::catch_unwind(move || dispatch(adapter, op_ref, input_ref))
            .unwrap_or_else(|panic| Err(panic_text(panic)))
    };
    respond(&id, outcome)
}

fn dispatch(adapter: &str, op: &str, input: &Value) -> Result<Value, String> {
    match adapter {
        "ext-json" => ext_json_adapter::execute(op, input),
        "fabric-crypto" => fabric_crypto_adapter::execute(op, input),
        "fle-crypto" => fle_crypto_adapter::execute(op, input),
        "fle-mesh-crypto" => fle_mesh_crypto_adapter::execute(op, input),
        "fle-erasure" => fle_erasure_adapter::execute(op, input),
        "fle-query-plane" => fle_query_plane_adapter::execute(op, input),
        "http-crud" => http_crud_adapter::execute(op, input),
        "type-mapping" => type_mapping_adapter::execute(op, input),
        "entity-authoring-parity" => entity_authoring_parity_adapter::execute(op, input),
        "sql" => sql_adapter::execute(op, input),
        "migrations" => migrations_adapter::execute(op, input),
        "write-path" => write_path_adapter::execute(op, input),
        "write-modes" => write_modes_adapter::execute(op, input),
        "ref-display" => ref_display_adapter::execute(op, input),
        "iana-pair" => iana_pair_adapter::execute(op, input),
        "sequence" => sequence_adapter::execute(op, input),
        "cache" => cache_adapter::execute(op, input),
        "read-path" => read_path_adapter::execute(op, input),
        "events" => events_adapter::execute(op, input),
        "schema-domain" => schema_domain_adapter::execute(op, input),
        "schema-ddl-generation" => schema_ddl_generation_adapter::execute(op, input),
        "schema-diff-evolution" => schema_diff_evolution_adapter::execute(op, input),
        "service-lifecycle" => service_lifecycle_adapter::execute(op, input),
        "entity-meta" => entity_meta_adapter::execute(op, input),
        "config-resolution" => config_resolution_adapter::execute(op, input),
        "auth-gateway-identity" => auth_gateway_identity_adapter::execute(op, input),
        "http-server-boot" => http_server_boot_adapter::execute(op, input),
        "rpc-route-dispatch" => rpc_route_dispatch_adapter::execute(op, input),
        "route-auth-rbac" => route_auth_rbac_adapter::execute(op, input),
        "route-apikey-auth" => route_apikey_auth_adapter::execute(op, input),
        "route-mfa-stepup" => route_mfa_stepup_adapter::execute(op, input),
        "route-sse-stream" => route_sse_stream_adapter::execute(op, input),
        "route-traffic-enforcement" => route_traffic_enforcement_adapter::execute(op, input),
        "entity-crud-core" => entity_crud_core_adapter::execute(op, input),
        "entity-extended-ops" => entity_extended_ops_adapter::execute(op, input),
        "entity-list-composition" => entity_list_composition_adapter::execute(op, input),
        "entity-meta-merge" => entity_meta_merge_adapter::execute(op, input),
        "nav-derivation" => nav_derivation_adapter::execute(op, input),
        "entity-export-engine" => entity_export_engine_adapter::execute(op, input),
        "service-routes-composition" => service_routes_composition_adapter::execute(op, input),
        "microservice-boot-env" => microservice_boot_env_adapter::execute(op, input),
        "message-key-provider" => message_key_provider_adapter::execute(op, input),
        "secret-vault-reader" => secret_vault_reader_adapter::execute(op, input),
        "boot-orchestration" => boot_orchestration_adapter::execute(op, input),
        "logger-format" => logger_format_adapter::execute(op, input),
        "http-provenance" => http_provenance_adapter::execute(op, input),
        "dal-error-mapping" => dal_error_mapping_adapter::execute(op, input),
        "entity-meta-derivation" => entity_meta_derivation_adapter::execute(op, input),
        "field-value-validation" => field_value_validation_adapter::execute(op, input),
        "canonical-json" => canonical_json_adapter::execute(op, input),
        "signature-ed25519" => signature_ed25519_adapter::execute(op, input),
        "brick-certification" => brick_certification_adapter::execute(op, input),
        other => Err(format!("unknown adapter '{other}'")),
    }
}

fn panic_text(panic: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = panic.downcast_ref::<&str>() {
        format!("panic: {s}")
    } else if let Some(s) = panic.downcast_ref::<String>() {
        format!("panic: {s}")
    } else {
        "panic: <untyped>".to_string()
    }
}

fn respond(id: &str, outcome: Result<Value, String>) -> String {
    let body = match outcome {
        Ok(output) => Value::object([
            ("id".to_string(), Value::string(id)),
            ("ok".to_string(), Value::Bool(true)),
            ("output".to_string(), output),
        ]),
        Err(error) => Value::object([
            ("id".to_string(), Value::string(id)),
            ("ok".to_string(), Value::Bool(false)),
            ("error".to_string(), Value::string(error)),
        ]),
    };
    ext_json_stringify(&body, None)
}
