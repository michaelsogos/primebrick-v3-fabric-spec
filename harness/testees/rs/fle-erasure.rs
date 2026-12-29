//! fle-erasure conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust chain:
//! entity-service write/read paths + the obliviate primitive, over the TRUE
//! MeshDekCustody of the rust sdk provisioned on the documented in-memory
//! mesh double (adopt_root + mark_anchor_sealed — the public seam), so the
//! crypto_keys destroy-check being measured is the production one, never a
//! fixture reimplementation.
//!
//! Mirror of harness/testees/py/fle-erasure-testee.py, itself the mirror of
//! tools/fle-erasure-fixture.ts: fixture entity with hot+cold secured
//! columns → REAL write path → REAL obliviateRows in ONE caller-owned
//! transaction → REAL post-erasure read/write paths. Reports raw outcomes —
//! never masks, never judges (positional volatile masking is runner-side).

use std::sync::OnceLock;

use primebrick_core::{OrderedObject, Value};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::EntityService;
use primebrick_dal_pg::executor::{ObliviateTarget, obliviate_rows};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::meta_merge::with_column_constraints;
use primebrick_dal_pg::migrations::engine::bare_server_message;
use primebrick_sdk::kms_mesh::{MeshDekCustody, MeshRootStore};

const FLE_ERA_SCHEMA: &str = "fabric_spec_fle_era";
const FLE_ERA_ACTOR: &str = "fixture-actor";

/// The fixture mesh root — 32 bytes of 7, byte-identical to the TS/python
/// fixture double (never a secret: fixture data, scratch schema).
const FIXTURE_ROOT: [u8; 32] = [7u8; 32];

/// fle_erasure_item — the conformance entity, mirroring the python
/// fixture declaration-for-declaration: every column explicit in the
/// derivation-output order (audit, deletable, then anonymized_at — the
/// hand-written decl IS what the TS auto-derivation yields), plus two
/// secured columns across the query-power spectrum (hot secret_text,
/// cold cold_note).
#[allow(dead_code)]
#[entity(table = "fle_erasure_items", schema = "fabric_spec_fle_era")]
pub struct FleErasureItemEntity {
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
    #[field_secured]
    #[column(pg_type = "text")]
    pub cold_note: Option<String>,
}

struct Live {
    runtime: tokio::runtime::Runtime,
    client: tokio_postgres::Client,
}

static LIVE: OnceLock<Result<Live, String>> = OnceLock::new();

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
        "fle-erasure-run" => {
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
        "DROP SCHEMA IF EXISTS \"{FLE_ERA_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{FLE_ERA_SCHEMA}\";
CREATE TABLE \"{FLE_ERA_SCHEMA}\".fle_erasure_items (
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
CREATE UNIQUE INDEX fle_erasure_items_uuid_idx ON \"{FLE_ERA_SCHEMA}\".fle_erasure_items (uuid);
CREATE TABLE \"{FLE_ERA_SCHEMA}\".fle_erasure_items_pii (
  entity_uuid   uuid NOT NULL PRIMARY KEY,
  secret_text   text,
  cold_note     text
);
CREATE TABLE \"{FLE_ERA_SCHEMA}\".crypto_keys (
  subject_id   text NOT NULL PRIMARY KEY,
  wrapped_dek  text,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  destroyed_at timestamptz
);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

// ── projections — the reference tagging split, byte-contract ───────────────

fn instant_iso(t: &primebrick_dal_pg::time::OffsetDateTime) -> String {
    primebrick_core::instant_iso_millis(t)
}

/// Echo-row tagging — mirror of describeValue keyed on the echo plane:
/// `version` is declared bigint-flavored and carries the tagged descriptor
/// even though the DDL column is integer (the write-path adapter doctrine).
fn describe_value(key: Option<&str>, value: &Value) -> Value {
    if key == Some("version") {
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

fn describe_row(row: &Value) -> Value {
    match row {
        Value::Object(o) => {
            let mut out = OrderedObject::new();
            for (k, v) in o.iter() {
                out.insert(k, describe_value(Some(k), v));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

/// Table-projection tagging — typeof-driven truth like the reference: the
/// physical int4 materializes as a plain number, instants tag, no key-driven
/// tagging fires here.
fn describe_raw_value(value: &Value) -> Value {
    match value {
        Value::Instant(t) => Value::object([
            ("k".to_string(), Value::string("instant")),
            ("v".to_string(), Value::string(instant_iso(t))),
        ]),
        Value::BigInt(i) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(i.to_string())),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        other => other.clone(),
    }
}

/// Semantic projection — mirror of projectEraTables: same SELECTs, same
/// column order (object key order is contract), same row ordering.
async fn project_tables(client: &tokio_postgres::Client) -> Result<Value, String> {
    async fn query_rows(
        client: &tokio_postgres::Client,
        sql: &str,
        cols: &[&str],
    ) -> Result<Value, String> {
        let rows = client
            .query(sql, &[])
            .await
            .map_err(|e| bare_server_message(&e))?;
        let mut out = Vec::new();
        for row in &rows {
            let raw = primebrick_dal_pg::executor::decode_row(row)
                .map_err(|e| format!("decode: {e}"))?;
            let mut rec = OrderedObject::new();
            for col in cols {
                let v = raw.get(*col).cloned().unwrap_or(Value::Null);
                rec.insert(*col, describe_raw_value(&v));
            }
            out.push(Value::Object(rec));
        }
        Ok(Value::Array(out))
    }
    // created_at of the key row is NOT projected — mirror of the TS fixture:
    // minted intra-step, its millisecond sharing with the base insert is
    // wall-clock luck no cross-step pacing fixes. Decorative for this
    // surface — the erasure facts are wrapped_present and destroyed_at.
    let base_rows = query_rows(
        client,
        &format!(
            "SELECT uuid, name, active, anonymized_at, version, deleted_at IS NOT NULL AS soft_deleted FROM \"{FLE_ERA_SCHEMA}\".fle_erasure_items ORDER BY id"
        ),
        &["uuid", "name", "active", "anonymized_at", "version", "soft_deleted"],
    )
    .await?;
    let crypto_keys = query_rows(
        client,
        &format!(
            "SELECT subject_id, wrapped_dek IS NOT NULL AS wrapped_present, destroyed_at FROM \"{FLE_ERA_SCHEMA}\".crypto_keys ORDER BY subject_id"
        ),
        &["subject_id", "wrapped_present", "destroyed_at"],
    )
    .await?;
    let pii_rows = query_rows(
        client,
        &format!(
            "SELECT entity_uuid, secret_text IS NOT NULL AS secret_text_present, cold_note IS NOT NULL AS cold_note_present FROM \"{FLE_ERA_SCHEMA}\".fle_erasure_items_pii ORDER BY entity_uuid"
        ),
        &["entity_uuid", "secret_text_present", "cold_note_present"],
    )
    .await?;
    Ok(Value::object([
        ("base_rows".to_string(), base_rows),
        ("crypto_keys".to_string(), crypto_keys),
        ("pii_rows".to_string(), pii_rows),
    ]))
}

/// Error outcome — mirror of the reference format_error: PG-originated
/// errors render `error: <primary>` with the sqlstate as error_code; typed
/// errors render `<js_name>: <message>` with their contractual code.
fn error_outcome(err_text: &str, err_code: Option<String>) -> Value {
    let mut out = OrderedObject::new();
    out.insert("kind", Value::string("thrown"));
    out.insert("error", Value::string(err_text));
    match err_code {
        Some(c) => out.insert("error_code", Value::string(c)),
        None => out.insert("error_code", Value::Null),
    }
    Value::Object(out)
}

fn service_error_parts(e: &primebrick_dal_pg::entity_service::ServiceError) -> (String, Option<String>) {
    // ServiceError carries the dal taxonomy in plain public fields — the
    // display form mirrors the reference `js_name: message` shape; the
    // stable code travels as the contractual error_code.
    (
        format!("{}: {}", e.js_name, e.message),
        Some(e.code.to_string()),
    )
}

fn fixture_composed_meta() -> Result<Value, String> {
    let authored = primebrick_core::ext_json_parse(
        r#"{
        "entity": "fle_erasure_item",
        "translation_key": "fle_erasure_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
          {"key": "name", "label_key": "fixture.entities.fle_erasure_item.fields.name", "type": "text", "order": 10},
          {"key": "active", "label_key": "fixture.entities.fle_erasure_item.fields.active", "type": "boolean", "order": 20},
          {"key": "secret_text", "label_key": "fixture.entities.fle_erasure_item.fields.secret_text", "type": "text", "order": 30},
          {"key": "cold_note", "label_key": "fixture.entities.fle_erasure_item.fields.cold_note", "type": "text", "order": 40}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]}
    }"#,
    )
    .map_err(|e| format!("authored meta parse: {e}"))?;
    with_column_constraints(&authored, &FleErasureItemEntity::META)
        .map_err(|e| format!("meta composition: {}", e.message))
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    if let Some(arrange) = obj_get(input, "arrange") {
        if let Some(Value::Array(sqls)) = obj_get(arrange, "sql") {
            for stmt in sqls {
                if let Some(text) = stmt.as_str() {
                    let rendered = text.replace("__SCHEMA__", FLE_ERA_SCHEMA);
                    client
                        .batch_execute(&rendered)
                        .await
                        .map_err(|e| bare_server_message(&e))?;
                }
            }
        }
    }

    // the PRODUCTION rust custody over the documented in-memory mesh double
    // — the destroy-check being measured is the real one, exactly like the
    // TS/python sides of the surface.
    // the mesh double is process-lifetime fixture state — OnceLock-static so
    // the custody Arc satisfies the 'static registry contract of the query
    // plane (the erasure surface never touches the registry, but the custody
    // port shape is shared).
    static MESH: OnceLock<MeshRootStore> = OnceLock::new();
    let mesh = MESH.get_or_init(|| {
        let mut m = MeshRootStore::new();
        m.adopt_root(1, &FIXTURE_ROOT);
        m.mark_anchor_sealed();
        m
    });
    let custody = std::sync::Arc::new(MeshDekCustody::new(mesh));

    let meta = fixture_composed_meta()?;
    let service = EntityService::new(
        client,
        &FleErasureItemEntity::META,
        meta,
        || FLE_ERA_ACTOR.to_string(),
        None,
    )
    .map_err(|e| format!("service construction: {}", e.message))?
    .with_fle_custody(Some(custody));

    let mut saved: std::collections::HashMap<String, Value> = std::collections::HashMap::new();
    let mut step_outcomes: Vec<Value> = Vec::new();
    let empty_steps: Vec<Value> = Vec::new();
    let steps = match obj_get(input, "steps") {
        Some(Value::Array(items)) => items.clone(),
        _ => empty_steps,
    };
    let mut first_step = true;
    for step in &steps {
        let outcome = async {
            // deterministic step pacing — mirror of the TS fixture
            // scaffolding: cross-step millisecond sharing must never be
            // wall-clock luck, or the count of distinct masked timestamp
            // tokens varies run to run and the frozen golden cannot hold.
            if !first_step {
                client
                    .batch_execute("SELECT pg_sleep(0.005)")
                    .await
                    .map_err(|e| (format!("error: {}", bare_server_message(&e)), None))?;
            }
            first_step = false;
            let kind = obj_get(step, "kind").and_then(|v| v.as_str()).unwrap_or("");
            match kind {
                "add" => {
                    let payload = obj_get(step, "payload").cloned().unwrap_or(Value::Null);
                    let row = service
                        .create(&payload)
                        .await
                        .map_err(|e| service_error_parts(&e))?;
                    if let Some(name) = obj_get(step, "save_as").and_then(|v| v.as_str()) {
                        saved.insert(name.to_string(), row.clone());
                    }
                    Ok::<Value, (String, Option<String>)>(Value::object([
                        ("kind".to_string(), Value::string("returned")),
                        ("result".to_string(), describe_row(&row)),
                    ]))
                }
                "get" => {
                    let uuid_from = obj_get(step, "uuid_from").and_then(|v| v.as_str()).unwrap_or("");
                    let uuid = saved
                        .get(uuid_from)
                        .and_then(|r| obj_get(r, "uuid"))
                        .and_then(|v| v.as_str())
                        .unwrap_or(uuid_from)
                        .to_string();
                    let row = service.get(&uuid).await.map_err(|e| service_error_parts(&e))?;
                    if let Some(name) = obj_get(step, "save_as").and_then(|v| v.as_str()) {
                        saved.insert(name.to_string(), row.clone());
                    }
                    Ok(Value::object([
                        ("kind".to_string(), Value::string("returned")),
                        ("result".to_string(), describe_row(&row)),
                    ]))
                }
                "update" => {
                    let uuid_from = obj_get(step, "uuid_from").and_then(|v| v.as_str()).unwrap_or("");
                    let reference = saved.get(uuid_from).cloned();
                    let uuid = reference
                        .as_ref()
                        .and_then(|r| obj_get(r, "uuid"))
                        .and_then(|v| v.as_str())
                        .unwrap_or(uuid_from)
                        .to_string();
                    let mut payload = match obj_get(step, "payload").cloned() {
                        Some(Value::Object(o)) => o,
                        _ => OrderedObject::new(),
                    };
                    if matches!(payload.get("version"), Some(Value::Str(s)) if s == "$ref")
                        && let Some(reference) = &reference
                        && let Some(version) = obj_get(reference, "version")
                    {
                        payload.insert("version", version.clone());
                    }
                    let row = service
                        .update(&uuid, &Value::Object(payload))
                        .await
                        .map_err(|e| service_error_parts(&e))?;
                    if let Some(name) = obj_get(step, "save_as").and_then(|v| v.as_str()) {
                        saved.insert(name.to_string(), row.clone());
                    }
                    Ok(Value::object([
                        ("kind".to_string(), Value::string("returned")),
                        ("result".to_string(), describe_row(&row)),
                    ]))
                }
                "delete" => {
                    let uuid_from = obj_get(step, "uuid_from").and_then(|v| v.as_str()).unwrap_or("");
                    let reference = saved.get(uuid_from).cloned();
                    let uuid = reference
                        .as_ref()
                        .and_then(|r| obj_get(r, "uuid"))
                        .and_then(|v| v.as_str())
                        .unwrap_or(uuid_from)
                        .to_string();
                    let version = reference
                        .as_ref()
                        .and_then(|r| obj_get(r, "version"))
                        .and_then(|v| match v {
                            Value::Number(n) => Some(*n as i64),
                            Value::BigInt(i) => i64::try_from(i.clone()).ok(),
                            _ => None,
                        })
                        .unwrap_or(0);
                    let row = service
                        .delete(&uuid, version)
                        .await
                        .map_err(|e| service_error_parts(&e))?;
                    if let Some(name) = obj_get(step, "save_as").and_then(|v| v.as_str()) {
                        saved.insert(name.to_string(), row.clone());
                    }
                    Ok(Value::object([
                        ("kind".to_string(), Value::string("returned")),
                        ("result".to_string(), describe_row(&row)),
                    ]))
                }
                "obliviate" => {
                    // the primitive under test inside ONE caller-owned
                    // transaction — mirror of the TS fixture (production
                    // shape: the domain op never runs the oblio in
                    // autocommit). The tx boundary makes now()
                    // transaction-time: every stamp of one oblio carries
                    // the SAME timestamp in every execution of every
                    // language — the autocommit variant made the
                    // distinct-timestamp count timing-dependent per
                    // millisecond, which the masked golden cannot freeze
                    // stably. The lane doctrine carries raw BEGIN/COMMIT —
                    // the transaction is a property of the connection,
                    // never of a type-level object.
                    let refs: Vec<String> = match obj_get(step, "targets") {
                        Some(Value::Array(items)) => items
                            .iter()
                            .filter_map(|v| v.as_str().map(|s| s.to_string()))
                            .collect(),
                        _ => obj_get(step, "uuid_from")
                            .and_then(|v| v.as_str())
                            .map(|s| vec![s.to_string()])
                            .unwrap_or_default(),
                    };
                    let targets: Vec<ObliviateTarget> = refs
                        .iter()
                        .map(|r| {
                            let uuid = saved
                                .get(r.as_str())
                                .and_then(|row| obj_get(row, "uuid"))
                                .and_then(|v| v.as_str())
                                .unwrap_or(r.as_str())
                                .to_string();
                            ObliviateTarget {
                                schema: FLE_ERA_SCHEMA.to_string(),
                                table: "fle_erasure_items".to_string(),
                                uuid,
                            }
                        })
                        .collect();
                    client
                        .batch_execute("BEGIN")
                        .await
                        .map_err(|e| (format!("error: {}", bare_server_message(&e)), None))?;
                    let outcome = obliviate_rows(client, &targets).await;
                    match outcome {
                        Ok(()) => {
                            client
                                .batch_execute("COMMIT")
                                .await
                                .map_err(|e| (format!("error: {}", bare_server_message(&e)), None))?;
                            Ok(Value::object([
                                ("kind".to_string(), Value::string("returned")),
                                ("result".to_string(), Value::Null),
                            ]))
                        }
                        Err(e) => {
                            let _ = client.batch_execute("ROLLBACK").await;
                            let text = match e.js_name {
                                Some(js) => format!("{js}: {}", e.message),
                                None => format!("error: {}", e.message),
                            };
                            Err((text, e.code.map(|c| c.to_string())))
                        }
                    }
                }
                "inspect" => {
                    let tables = project_tables(client)
                        .await
                        .map_err(|e| (e, None))?;
                    Ok(Value::object([
                        ("kind".to_string(), Value::string("returned")),
                        ("result".to_string(), tables),
                    ]))
                }
                other => Err((format!("unknown step kind '{other}'"), None)),
            }
        }
        .await;
        match outcome {
            Ok(v) => step_outcomes.push(v),
            Err((text, code)) => step_outcomes.push(error_outcome(&text, code)),
        }
    }
    let tables = project_tables(client).await?;
    // the scratch schema dies with the scenario — mirror of the reference
    // cleanup, best-effort (a failure here never degrades the outcome).
    let _ = client
        .batch_execute(&format!(
            "DROP SCHEMA IF EXISTS \"{FLE_ERA_SCHEMA}\" CASCADE"
        ))
        .await;
    let outcome = Value::object([
        ("steps".to_string(), Value::Array(step_outcomes)),
        ("tables".to_string(), tables),
    ]);
    Ok(Value::object([
        ("k".to_string(), Value::string("fle-erasure-outcome")),
        ("v".to_string(), outcome),
    ]))
}
