//! ref-display-joins conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust entity
//! service composition. Per harness/testee-protocol.md ref-display-run op:
//! execute the declared scenario against live PG, report the raw captured
//! outcome — never mask, never judge (positional volatile masking is
//! runner-side).
//!
//! The fixture scaffolding (schema DDL, arrangement, table projection)
//! mirrors tools/ref-display-fixture.ts contractually; the implementation
//! under test is the rust composition. Registration order mirrors the
//! reference exactly: targets first (composite template on customer,
//! single-token on carrier), the referrer after — the ghost target is never
//! built anywhere, so its degradation is structural.

use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_service::make_entity_service;
use primebrick_dal_pg::executor::decode_row;
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;

const RD_SCHEMA: &str = "fabric_spec_rd";
const RD_ACTOR: &str = "fixture-actor";

// ── fixture entities — two display-joined targets (composite template and
//    single-token template) plus the referrer carrying three ref columns:
//    customer_uuid → registered composite target, carrier_uuid → registered
//    single-token target, ghost_uuid → a name NEVER registered (degradation
//    census). Audit fields declared EXPLICITLY in contract order — the
//    write-modes/list-composition fixtures froze this same shape. ──────────

#[allow(dead_code)]
#[entity(table = "ref_customers", schema = "fabric_spec_rd")]
pub struct RefCustomerEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub ragione_sociale: String,
    #[column(pg_type = "varchar", nullable)]
    pub codice: Option<String>,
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
}

#[allow(dead_code)]
#[entity(table = "ref_carriers", schema = "fabric_spec_rd")]
pub struct RefCarrierEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub label: String,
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
}

#[allow(dead_code)]
#[entity(table = "ref_orders", schema = "fabric_spec_rd")]
pub struct RefOrderEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[unique]
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[column(pg_type = "varchar")]
    pub note: String,
    #[ref_entity("ref_customer")]
    #[column(pg_type = "uuid", nullable)]
    pub customer_uuid: Option<String>,
    #[ref_entity("ref_carrier")]
    #[column(pg_type = "uuid", nullable)]
    pub carrier_uuid: Option<String>,
    #[ref_entity("ref_ghost")]
    #[column(pg_type = "uuid", nullable)]
    pub ghost_uuid: Option<String>,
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
}

fn order_meta() -> Value {
    primebrick_core::ext_json_parse(
        r#"{
        "entity": "ref_order",
        "translation_key": "ref_order",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "note",
        "columns": [
            {"key": "note", "label_key": "fixture.entities.ref_order.fields.note", "type": "text", "order": 10},
            {"key": "customer_uuid", "label_key": "fixture.entities.ref_order.fields.customer_uuid", "type": "ref", "order": 20, "nullable": true},
            {"key": "carrier_uuid", "label_key": "fixture.entities.ref_order.fields.carrier_uuid", "type": "ref", "order": 30, "nullable": true}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "note", "dir": "asc"}, "default_page_size": 25, "page_size_options": [25]}
    }"#,
    )
    .unwrap_or(Value::Null)
}

fn customer_meta() -> Value {
    primebrick_core::ext_json_parse(
        r#"{
        "entity": "ref_customer",
        "translation_key": "ref_customer",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "ragione_sociale",
        "columns": [
            {"key": "ragione_sociale", "label_key": "fixture.entities.ref_customer.fields.ragione_sociale", "type": "text", "order": 10}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]}
    }"#,
    )
    .unwrap_or(Value::Null)
}

fn carrier_meta() -> Value {
    primebrick_core::ext_json_parse(
        r#"{
        "entity": "ref_carrier",
        "translation_key": "ref_carrier",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "label",
        "columns": [
            {"key": "label", "label_key": "fixture.entities.ref_carrier.fields.label", "type": "text", "order": 10}
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]}
    }"#,
    )
    .unwrap_or(Value::Null)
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
                "DATABASE_URL missing — the harness passes it per the WP6 decision of record".to_string()
            })?;
            let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .map_err(|e| bare_server_message(&e))?;
            tokio_spawn_logless(connection);
            Ok::<_, String>(client)
        })?;
        Ok(Live { runtime, client })
    }) {
        Ok(l) => Ok(l),
        Err(e) => Err(e.clone()),
    }
}

fn tokio_spawn_logless(
    connection: tokio_postgres::Connection<tokio_postgres::Socket, tokio_postgres::tls::NoTlsStream>,
) {
    tokio::spawn(async move {
        let _ = connection.await;
    });
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "ref-display-run" => {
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
    let audit_cols = "created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '',
      version integer NOT NULL DEFAULT 1";
    let ddl = format!(
        "DROP SCHEMA IF EXISTS \"{RD_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{RD_SCHEMA}\";
CREATE TABLE \"{RD_SCHEMA}\".ref_customers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL, ragione_sociale varchar(255) NOT NULL, codice varchar(50), {audit_cols});
CREATE UNIQUE INDEX ref_customers_uuid_idx ON \"{RD_SCHEMA}\".ref_customers (uuid);
CREATE TABLE \"{RD_SCHEMA}\".ref_carriers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL, label varchar(255) NOT NULL, {audit_cols});
CREATE UNIQUE INDEX ref_carriers_uuid_idx ON \"{RD_SCHEMA}\".ref_carriers (uuid);
CREATE TABLE \"{RD_SCHEMA}\".ref_orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid uuid NOT NULL, note varchar(255) NOT NULL,
  customer_uuid uuid, carrier_uuid uuid, ghost_uuid uuid, {audit_cols});
CREATE UNIQUE INDEX ref_orders_uuid_idx ON \"{RD_SCHEMA}\".ref_orders (uuid);"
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

/// Table-row projection: tagging decided by the DRIVER-OID truth the decode
/// layer already captured — BigInt values (int8 columns) carry the bigint
/// descriptor, int4 stays a plain number, exactly like the reference split.
fn describe_raw_value(value: &Value) -> Value {
    match value {
        Value::Null => Value::Null,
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

/// semantic bigint tagging (service-boundary doctrine, the write-modes
/// precedent): `version` is bigint-represented at the reference service edge
/// even at int4 storage; `total` is COUNT(*) — int8 physics by construction.
/// Instants arrive as bare ISO strings already (the DTO conversion edge) and
/// pass through untouched.
fn svc_column_bigint_semantic(key: &str) -> bool {
    for c in RefOrderEntity::META.columns {
        if c.name == key {
            return matches!(c.pg_type, "int8" | "bigint") || c.audit == Some("version");
        }
    }
    false
}

fn bigint_envelope(digits: String) -> Value {
    Value::object([
        ("k".to_string(), Value::string("bigint")),
        ("v".to_string(), Value::string(digits)),
    ])
}

fn describe_svc_node(key: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|v| describe_svc_node(None, v))
                .collect(),
        ),
        Value::Object(obj) => {
            let mut out = primebrick_core::OrderedObject::new();
            for (k, v) in obj.iter() {
                out.insert(k, describe_svc_node(Some(k), v));
            }
            Value::Object(out)
        }
        other => {
            let bigintish = match key {
                Some("total") => true,
                Some(k) => svc_column_bigint_semantic(k),
                None => false,
            };
            if bigintish {
                match other {
                    Value::BigInt(i) => return bigint_envelope(i.to_string()),
                    Value::Number(n) if n.fract() == 0.0 => {
                        return bigint_envelope(format!("{}", *n as i64));
                    }
                    _ => {}
                }
            }
            other.clone()
        }
    }
}

async fn project_tables(client: &tokio_postgres::Client) -> Result<Value, String> {
    let mut out = primebrick_core::OrderedObject::new();
    for table in ["ref_customers", "ref_carriers", "ref_orders"] {
        let sql = format!("SELECT * FROM \"{RD_SCHEMA}\".{table} ORDER BY id");
        let rows = client
            .query(&sql, &[])
            .await
            .map_err(|e| bare_server_message(&e))?;
        let mut records = Vec::new();
        for row in &rows {
            let raw = decode_row(row)?;
            let mut rec = primebrick_core::OrderedObject::new();
            for (k, v) in raw.iter() {
                rec.insert(k, describe_raw_value(v));
            }
            records.push(Value::Object(rec));
        }
        out.insert(table, Value::Array(records));
    }
    Ok(Value::Object(out))
}

fn format_svc_error(err: &primebrick_dal_pg::entity_service::ServiceError) -> (String, Value) {
    (
        format!("{}: {}", err.js_name, err.message),
        Value::string(err.code),
    )
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let outcome: Result<Value, String> = async {
        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", RD_SCHEMA);
                    client
                        .batch_execute(&sql)
                        .await
                        .map_err(|e| bare_server_message(&e))?;
                }
            }
        }
        let op = obj_get(input, "op").ok_or("missing op")?;
        let kind = obj_get(op, "kind").and_then(|v| v.as_str()).unwrap_or("");
        if kind != "svc-list" && kind != "svc-get" {
            Err(format!("unknown op kind '{kind}'"))?;
        }

        // registration order mirrors the reference fixture exactly: targets
        // first (composite template on customer, single-token on carrier),
        // the referrer after — the ghost target never builds anywhere, so its
        // degradation is structural. Construction validation IS the measured
        // outcome of the contradictory-registration cases — captured with the
        // same svc-thrown shape, never converted.
        enum Outcome {
            Svc(Value),
            SvcThrown(primebrick_dal_pg::entity_service::ServiceError),
        }

        let construction = (|| {
            make_entity_service(
                client,
                &RefCustomerEntity::META,
                customer_meta(),
                || RD_ACTOR.to_string(),
                Some("${ragione_sociale} (${codice})"),
            )?;
            make_entity_service(
                client,
                &RefCarrierEntity::META,
                carrier_meta(),
                || RD_ACTOR.to_string(),
                Some("${label}"),
            )?;
            make_entity_service(client, &RefOrderEntity::META, order_meta(), || RD_ACTOR.to_string(), None)
        })();

        let outcome = match construction {
            Err(e) => Outcome::SvcThrown(e),
            Ok(service) => match kind {
                "svc-list" => {
                    let q = Value::object([
                        ("sort_key".to_string(), Value::string("note")),
                        ("sort_dir".to_string(), Value::string("asc")),
                    ]);
                    match service.list(&q).await {
                        Ok(v) => Outcome::Svc(v),
                        Err(e) => Outcome::SvcThrown(e),
                    }
                }
                "svc-get" => {
                    let uuid_arg = obj_get(op, "uuid")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    match service.get(&uuid_arg).await {
                        Ok(v) => Outcome::Svc(v),
                        Err(e) => Outcome::SvcThrown(e),
                    }
                }
                _ => unreachable!("kind validated above"),
            },
        };

        match outcome {
            Outcome::Svc(v) => {
                let projected = describe_svc_node(None, &v);
                let mut out = primebrick_core::OrderedObject::new();
                out.insert("kind", Value::string("returned"));
                out.insert("result", projected);
                out.insert("tables", project_tables(client).await?);
                Ok(Value::Object(out))
            }
            Outcome::SvcThrown(e) => {
                let (text, code) = format_svc_error(&e);
                let mut out = primebrick_core::OrderedObject::new();
                out.insert("kind", Value::string("thrown"));
                out.insert("error", Value::string(text));
                out.insert("error_code", code);
                out.insert("tables", project_tables(client).await?);
                Ok(Value::Object(out))
            }
        }
    }
    .await;

    // the schema always drops — mirroring the reference finally-block.
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{RD_SCHEMA}\" CASCADE"))
        .await;
    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("ref-display-outcome")),
        ("v".to_string(), outcome),
    ]))
}
