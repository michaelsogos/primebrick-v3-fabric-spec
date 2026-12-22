//! schema-domain conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust schema
//! domain module (primebrick-dal-pg schema_domain). Per
//! harness/testee-protocol.md schema-domain-run op: execute the declared
//! scenario, report the raw outcome — never mask, never judge. Connection
//! scenarios run against live PG with the real session-configuration path;
//! SHOW values are read back on the same connection, fresh per scenario —
//! mirroring the python reference testee exactly.

use std::sync::OnceLock;

use primebrick_core::{OrderedObject, Value};
use primebrick_dal_pg::executor::DalError;
use primebrick_dal_pg::migrations::engine::bare_server_message;
use primebrick_dal_pg::schema_domain::{
    configure_connection_session, configure_schema_domain, reset_schema_domain,
    resolve_entity_schema,
};

fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
    match RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())
    }) {
        Ok(r) => Ok(r),
        Err(e) => Err(e.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "schema-domain-run" => execute_scenario(input),
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

fn format_thrown(err: &DalError) -> Value {
    let text = match err.js_name {
        Some(js) => format!("{js}: {}", err.message),
        None => format!("Error: {}", err.message),
    };
    let code = match err.code {
        Some(c) => Value::string(c),
        None => Value::Null,
    };
    Value::object([
        ("kind".to_string(), Value::string("thrown")),
        ("error".to_string(), Value::string(text)),
        ("error_code".to_string(), code),
    ])
}

fn returned(value: Value) -> Value {
    Value::object([
        ("kind".to_string(), Value::string("returned")),
        ("value".to_string(), value),
    ])
}

/// The reference passes array-valued inputs straight through — the module
/// validates element shapes itself. Anything that is not an array maps to
/// None, mirroring the python isinstance check.
fn array_input<'a>(inp: &'a Value, key: &str) -> Option<&'a [Value]> {
    obj_get(inp, key).and_then(|v| v.as_array())
}

fn execute_scenario(scenario: &Value) -> Result<Value, String> {
    let kind = obj_get(scenario, "kind")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let inp = obj_get(scenario, "input").cloned().unwrap_or(Value::Null);
    reset_schema_domain();
    let outcome = execute_kind(&kind, &inp);
    // the domain is a deliberate global — reset in every branch, exactly
    // like the reference testee's finally.
    reset_schema_domain();
    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("schema-domain-outcome")),
        ("v".to_string(), outcome),
    ]))
}

fn execute_kind(kind: &str, inp: &Value) -> Result<Value, String> {
    match kind {
        "configure" => {
            let schemas = array_input(inp, "schemas");
            let shared = array_input(inp, "sharedTables");
            match configure_schema_domain(schemas, shared) {
                Ok(domain) => {
                    let mut shared_sorted = domain.shared_tables.clone();
                    shared_sorted.sort();
                    Ok(returned(Value::object([
                        ("primary".to_string(), Value::string(domain.primary)),
                        (
                            "allowed".to_string(),
                            Value::Array(domain.allowed.iter().map(Value::string).collect()),
                        ),
                        (
                            "sharedTables".to_string(),
                            Value::Array(shared_sorted.iter().map(Value::string).collect()),
                        ),
                    ])))
                }
                Err(err) => Ok(format_thrown(&err)),
            }
        }
        "resolve" => {
            let outcome = (|| {
                if let Some(domain_schemas) = array_input(inp, "domainSchemas") {
                    let shared = array_input(inp, "sharedTables");
                    configure_schema_domain(Some(domain_schemas), shared)?;
                }
                resolve_entity_schema(
                    obj_get(inp, "tableSchema").and_then(|v| v.as_str()),
                    obj_get(inp, "tableName").and_then(|v| v.as_str()),
                    "public",
                )
            })();
            match outcome {
                Ok(resolved) => Ok(returned(Value::object([(
                    "resolved".to_string(),
                    Value::string(resolved),
                )]))),
                Err(err) => Ok(format_thrown(&err)),
            }
        }
        "connection" => {
            let rt = runtime()?;
            rt.block_on(execute_connection(inp))
        }
        other => Err(format!("unknown scenario kind {other}")),
    }
}

fn string_list(inp: &Value, key: &str) -> Option<Vec<String>> {
    array_input(inp, key).map(|items| {
        items
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect()
    })
}

fn int_input(inp: &Value, key: &str) -> Option<i64> {
    match obj_get(inp, key) {
        // ext-json integers materialize as BigInt — decimal-text parsing is
        // exact for the small positive magnitudes this input carries
        Some(Value::BigInt(v)) => v.to_string().parse::<i64>().ok(),
        Some(Value::Number(n)) => Some(*n as i64),
        _ => None,
    }
}

async fn execute_connection(inp: &Value) -> Result<Value, String> {
    let url = std::env::var("DATABASE_URL")
        .map_err(|_| "DATABASE_URL missing — the harness passes it per the WP6 decision of record".to_string())?;
    // fresh connection per scenario — the reference testee opens and closes
    // one per case; session state must never leak across scenarios.
    let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .map_err(|e| bare_server_message(&e))?;
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let schemas = string_list(inp, "schemas");
    let timeout_ms = int_input(inp, "statementTimeoutMs");
    let app_name = obj_get(inp, "applicationName")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    configure_connection_session(
        &client,
        schemas.as_deref(),
        timeout_ms,
        app_name.as_deref(),
    )
    .await
    .map_err(|e| e.message)?;
    let mut out = OrderedObject::new();
    for setting in ["search_path", "statement_timeout", "application_name"] {
        let sql = format!("SHOW {setting}");
        let rows = client.query(&sql, &[]).await.map_err(|e| bare_server_message(&e))?;
        let value: &str = rows
            .first()
            .ok_or_else(|| format!("SHOW {setting} returned no rows"))?
            .get(0);
        out.insert(setting, Value::string(value));
    }
    Ok(returned(Value::Object(out)))
}
