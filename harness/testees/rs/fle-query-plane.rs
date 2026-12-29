//! fle-query-plane conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust chain:
//! entity-service list composition + the RAM query index (piece 6), over a
//! fixed-DEK fake custody byte-identical to the TS/python fixture — sha256
//! of the fixture namespace, zero storage interaction. Reports raw outcomes
//! — never masks, never judges.
//!
//! Mirror of harness/testees/py/fle-query-plane-testee.py, itself the mirror
//! of tools/fle-query-plane-fixture.ts: fixture entity with hot+cold secured
//! columns, arrangement ciphertext replayed verbatim from the frozen golden
//! SQL. The fixture scaffolding mirrors the python testee contractually;
//! the implementation under test is the rust composition layer.

use std::sync::OnceLock;

use primebrick_core::{OrderedObject, Value};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::EntityService;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const FLE_QP_SCHEMA: &str = "fabric_spec_fle_qp";
const FLE_QP_ACTOR: &str = "fixture-actor";

/// The fixed fixture DEK — sha256("fle-query-plane-fixture-dek") digest bytes,
/// byte-identical derivation to the TS fixture (crypto.createHash sha256 hex
/// digest bytes): cdd9c96b3485a4a1774defa60012a83b49a2580f6d162e95a2cc353f
/// a5de2182. Frozen as a constant — the derivation input is a fixed fixture
/// namespace, so the digest is a constant by construction.
const FIXTURE_DEK: [u8; 32] = [
    205, 217, 201, 107, 52, 133, 164, 161, 119, 77, 239, 166, 0, 18, 168, 59, 73, 162, 88, 15,
    109, 22, 46, 149, 162, 204, 53, 63, 165, 222, 33, 130,
];

/// Mirror of the TS fixtureCustody — fixed-DEK resolution, zero storage
/// interaction. resolve_dek is the rust custody-port shape (RS-W53).
struct FakeCustody;

impl primebrick_dal_pg::field_write_path::FieldKeyCustody for FakeCustody {
    fn resolve_dek<'c>(
        &'c self,
        _conn: &'c tokio_postgres::Client,
        _schema: &'c str,
        _subject: &'c str,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<Output = Result<Vec<u8>, primebrick_dal_pg::executor::DalError>>
                + Send
                + 'c,
        >,
    > {
        Box::pin(async move { Ok(FIXTURE_DEK.to_vec()) })
    }
}

/// fle_query_item — the conformance entity, mirroring the python fixture
/// declaration-for-declaration: canonical audit+deletable skeleton plus the
/// three secured columns across the query-power spectrum. anonymized_at is
/// explicit here because the hand-written decl IS the derivation output shape
/// (write-once, instant, timestamptz, nullable).
#[allow(dead_code)]
#[entity(table = "fle_query_items", schema = "fabric_spec_fle_qp")]
pub struct FleQueryItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub name: String,
    #[column(pg_type = "boolean")]
    pub active: bool,
    #[audit_field("created_at")]
    #[column(pg_type = "timestamptz")]
    pub created_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("created_by")]
    #[column(pg_type = "text")]
    pub created_by: String,
    #[audit_field("updated_at")]
    #[column(pg_type = "timestamptz")]
    pub updated_at: primebrick_dal_pg::time::OffsetDateTime,
    #[audit_field("updated_by")]
    #[column(pg_type = "text")]
    pub updated_by: String,
    #[audit_field("version")]
    #[column(pg_type = "int4")]
    pub version: i32,
    #[deletable_field("deleted_at")]
    #[column(pg_type = "timestamptz")]
    pub deleted_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
    #[deletable_field("deleted_by")]
    #[column(pg_type = "text")]
    pub deleted_by: Option<String>,
    #[column(pg_type = "timestamptz", write_mode = "once")]
    pub anonymized_at: Option<primebrick_dal_pg::time::OffsetDateTime>,
    #[field_secured(hot)]
    #[column(pg_type = "text")]
    pub secret_text: Option<String>,
    #[field_secured(hot)]
    #[column(pg_type = "int4")]
    pub secret_number: Option<i32>,
    #[field_secured]
    #[column(pg_type = "text")]
    pub cold_note: Option<String>,
}

struct Live {
    runtime: tokio::runtime::Runtime,
    client: tokio_postgres::Client,
}

static LIVE: OnceLock<Result<Live, String>> = OnceLock::new();

/// ONE long-lived connection per testee process — the production shape (the
/// brick never closes its dal connection until shutdown). The RAM index
/// registry is process-global; scenario-scoped connections would poison the
/// registry with dead channels (python mirror-note, measured there).
fn live() -> Result<&'static Live, String> {
    match LIVE.get_or_init(|| {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        let client = runtime.block_on(async {
            let url = std::env::var("DATABASE_URL").map_err(|_| {
                "DATABASE_URL missing — the harness passes it per the WP6 decision of record"
                    .to_string()
            })?;
            let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .map_err(|e| bare_server_message(&e))?;
            tokio::spawn(async move {
                let _ = connection.await;
            });
            Ok::<_, String>(client)
        })?;
        Ok(Live { runtime, client })
    }) {
        Ok(l) => Ok(l),
        Err(e) => Err(e.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "fle-query-plane-run" => {
            let live = live()?;
            live.runtime.block_on(execute_scenario(&live.client, input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

async fn reset_schema(client: &tokio_postgres::Client) -> Result<(), String> {
    let ddl = format!(
        "DROP SCHEMA IF EXISTS \"{FLE_QP_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{FLE_QP_SCHEMA}\";
CREATE TABLE \"{FLE_QP_SCHEMA}\".fle_query_items (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid          uuid NOT NULL DEFAULT uuidv7(),
  name          varchar(255) NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  anonymized_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text NOT NULL DEFAULT '',
  version       integer NOT NULL DEFAULT 1,
  deleted_at    timestamptz,
  deleted_by    text
);
CREATE UNIQUE INDEX fle_query_items_uuid_idx ON \"{FLE_QP_SCHEMA}\".fle_query_items (uuid);
CREATE TABLE \"{FLE_QP_SCHEMA}\".fle_query_items_pii (
  entity_uuid   uuid NOT NULL PRIMARY KEY,
  secret_text   text,
  secret_number text,
  cold_note     text
);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

/// Mirror of FLE_QP_META composed through with_column_constraints — the
/// production-faithful shape the service consumes in real bricks.
fn fixture_composed_meta() -> Result<Value, String> {
    let authored = primebrick_core::ext_json_parse(
        r#"{
        "entity": "fle_query_item",
        "translation_key": "fle_query_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
          {"key": "name", "label_key": "fixture.entities.fle_query_item.fields.name", "type": "text", "order": 10},
          {"key": "active", "label_key": "fixture.entities.fle_query_item.fields.active", "type": "boolean", "order": 20},
          {"key": "secret_text", "label_key": "fixture.entities.fle_query_item.fields.secret_text", "type": "text", "order": 30},
          {"key": "secret_number", "label_key": "fixture.entities.fle_query_item.fields.secret_number", "type": "number", "order": 40},
          {"key": "cold_note", "label_key": "fixture.entities.fle_query_item.fields.cold_note", "type": "text", "order": 50}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]}
    }"#,
    )
    .map_err(|e| format!("authored meta parse: {e}"))?;
    with_column_constraints(&authored, &FleQueryItemEntity::META)
        .map_err(|e| format!("meta composition: {}", e.message))
}

// ── projections — the reference tagging split, byte-contract ───────────────

fn instant_iso(t: &primebrick_dal_pg::time::OffsetDateTime) -> String {
    primebrick_core::instant_iso_millis(t)
}

/// bigint representation doctrine (column-pg-io.ts:199) — plus the codec
/// doctrine of this surface: python int IS the JS bigint analog (ext-json
/// roundtrip materializes integer scalars as bigint), so the deserialized
/// secured numeric column tags exactly like the audit version column.
fn is_bigint_key(key: &str) -> bool {
    key == "version" || key == "secret_number"
}

fn describe_value(key: Option<&str>, value: &Value) -> Value {
    if let Some(k) = key
        && is_bigint_key(k)
    {
        match value {
            Value::Number(n) if n.fract() == 0.0 => {
                return Value::object([
                    ("k".to_string(), Value::string("bigint")),
                    ("v".to_string(), Value::string(format!("{}", *n as i64))),
                ]);
            }
            Value::BigInt(i) => {
                return Value::object([
                    ("k".to_string(), Value::string("bigint")),
                    ("v".to_string(), Value::string(i.to_string())),
                ]);
            }
            _ => {}
        }
    }
    match value {
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(instant_iso(t))),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        Value::Object(o) => {
            let mut out = OrderedObject::new();
            for (k, v) in o.iter() {
                out.insert(k, describe_value(Some(k), v));
            }
            Value::Object(out)
        }
        Value::Array(items) => {
            Value::Array(items.iter().map(|x| describe_value(None, x)).collect())
        }
        other => other.clone(),
    }
}

/// Mirror of the python describe_result: total tags bigint, rows tag per-key,
/// everything else typeof-driven.
fn describe_result(result: &Value) -> Value {
    let Some(obj) = result.as_object() else {
        return result.clone();
    };
    let mut out = OrderedObject::new();
    for (k, v) in obj.iter() {
        if k == "total" {
            match v {
                Value::BigInt(i) => {
                    out.insert(
                        k,
                        Value::object([
                            ("k".to_string(), Value::string("bigint")),
                            ("v".to_string(), Value::string(i.to_string())),
                        ]),
                    );
                    continue;
                }
                Value::Number(n) if n.fract() == 0.0 => {
                    out.insert(
                        k,
                        Value::object([
                            ("k".to_string(), Value::string("bigint")),
                            ("v".to_string(), Value::string(format!("{}", *n as i64))),
                        ]),
                    );
                    continue;
                }
                _ => {}
            }
        }
        if k == "rows"
            && let Value::Array(rows) = v
        {
            let described: Vec<Value> = rows
                .iter()
                .map(|row| {
                    if let Value::Object(ro) = row {
                        let mut rec = OrderedObject::new();
                        for (rk, rv) in ro.iter() {
                            rec.insert(rk, describe_value(Some(rk), rv));
                        }
                        Value::Object(rec)
                    } else {
                        row.clone()
                    }
                })
                .collect();
            out.insert(k, Value::Array(described));
            continue;
        }
        out.insert(k, describe_value(Some(k), v));
    }
    Value::Object(out)
}

fn service_error_parts(e: &primebrick_dal_pg::entity_service::ServiceError) -> (String, Option<String>) {
    (
        format!("{}: {}", e.js_name, e.message),
        Some(e.code.to_string()),
    )
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    let outcome = async {
        reset_schema(client).await.map_err(|e| (format!("error: {e}"), None))?;
        if let Some(arrange) = obj_get(input, "arrange") {
            if let Some(Value::Array(sqls)) = obj_get(arrange, "sql") {
                for stmt in sqls {
                    if let Some(text) = stmt.as_str() {
                        let rendered = text.replace("__SCHEMA__", FLE_QP_SCHEMA);
                        client
                            .batch_execute(&rendered)
                            .await
                            .map_err(|e| (format!("error: {}", bare_server_message(&e)), None))?;
                    }
                }
            }
        }
        client
            .batch_execute(&format!("SET search_path TO \"{FLE_QP_SCHEMA}\""))
            .await
            .map_err(|e| (format!("error: {}", bare_server_message(&e)), None))?;

        let custody = std::sync::Arc::new(FakeCustody);
        let meta = fixture_composed_meta().map_err(|e| (e, None))?;
        let service = EntityService::new(client, &FleQueryItemEntity::META, meta, || FLE_QP_ACTOR.to_string(), None)
            .map_err(|e| (format!("Error: service construction: {}", e.message), None))?
            .with_fle_custody(Some(custody));

        let query = obj_get(input, "op")
            .and_then(|op| obj_get(op, "query"))
            .cloned()
            .unwrap_or(Value::object([]));
        match service.list(&query).await {
            Ok(result) => Ok::<Value, (String, Option<String>)>(Value::object([
                ("kind".to_string(), Value::string("returned")),
                ("result".to_string(), describe_result(&result)),
            ])),
            Err(e) => {
                let (text, code) = service_error_parts(&e);
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    (
                        "error_code".to_string(),
                        code.map(Value::string).unwrap_or(Value::Null),
                    ),
                ]))
            }
        }
    }
    .await;

    // schema cleanup rides the finally-contract exactly like the python
    // testee — the scenario never leaks its scratch namespace, whatever the
    // outcome was.
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{FLE_QP_SCHEMA}\" CASCADE"))
        .await;

    match outcome {
        Ok(v) => Ok(Value::object([
            ("k".to_string(), Value::string("fle-query-plane-outcome")),
            ("v".to_string(), v),
        ])),
        Err((text, code)) => {
            let mut thrown = OrderedObject::new();
            thrown.insert("kind", Value::string("thrown"));
            thrown.insert("error", Value::string(text));
            thrown.insert(
                "error_code",
                code.map(Value::string).unwrap_or(Value::Null),
            );
            Ok(Value::object([
                ("k".to_string(), Value::string("fle-query-plane-outcome")),
                ("v".to_string(), Value::Object(thrown)),
            ]))
        }
    }
}
