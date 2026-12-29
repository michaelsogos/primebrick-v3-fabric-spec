//! events conformance adapter — protocol translation only, zero
//! reimplementation. Thin stdin/stdout adapter over the REAL Rust
//! entity-events write path (primebrick-dal-pg EntityService + primebrick-sdk
//! NATS emission port). Per harness/testee-protocol.md events-run op: execute
//! the declared scenario against live PG+NATS, capture the events back FROM
//! THE STREAM (unsealed with the fixture key — stream-side truth, never
//! port-side interception), report the raw captured outcome — never mask,
//! never judge (positional volatile masking is runner-side).
//!
//! The fixture scaffolding mirrors harness/testees/py/events-testee.py
//! contractually; the implementation under test is imported from the sibling
//! checkouts SOURCE — never a copy. Zero-residue doctrine: the fixture
//! subject space `events.spec.>` is purged post-capture in every outcome
//! branch.

use std::sync::OnceLock;

use futures_util::StreamExt;
use primebrick_core::{MessageEnvelope, OrderedObject, Value, ext_json_parse, open_envelope};
use primebrick_dal_pg::entity;
use primebrick_dal_pg::entity_events::EntityService;
use primebrick_dal_pg::executor::{DalError, write_meta_from_entity};
use primebrick_dal_pg::meta::PrimebrickEntity;
use primebrick_dal_pg::migrations::engine::bare_server_message;
use primebrick_sdk::message_key_provider::{MESSAGE_KEY_PART_A, MessageKeyMaterial, MessageKeyProvider};
use primebrick_sdk::nats_events::{
    ENTITY_EVENTS_STREAM, ensure_entity_events_stream, make_nats_entity_event_port,
};

const WRITE_SCHEMA: &str = "fabric_spec_write";
const EVENTS_SERVICE_CODE: &str = "spec";
// mirror of the python testee doctrine: literal IPv4 loopback — SAME broker,
// SAME port; NATS_URL override crosses the docker boundary by suffix rule.
const EVENTS_NATS_URL_DEFAULT: &str = "nats://127.0.0.1:4222";
// fixture-fake key material — labeled fake by construction, never a real
// secret. SAME value as the TS/python fixtures: the contract is cross-language.
const FIXTURE_PART_B: &str = "FIXTURE-FAKE-parteB-events-surface";

/// write_item — the conformance entity, mirroring the python fixture
/// declaration-for-declaration: surrogate bigint key, uuid handle, unique
/// name, unique nullable email, nullable description, audit trail ON.
#[allow(dead_code)]
#[entity(table = "write_items", schema = "fabric_spec_write", auditable, deletable, audit_trail)]
pub struct WriteItemEntity {
    #[key]
    #[column(pg_type = "bigint")]
    pub id: i64,
    #[column(pg_type = "uuid")]
    pub uuid: String,
    #[unique]
    #[column(pg_type = "varchar")]
    pub name: String,
    #[unique]
    pub email: Option<String>,
    pub description: Option<String>,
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
            let url = std::env::var("DATABASE_URL")
                .map_err(|_| "DATABASE_URL missing — the harness passes it per the WP6 decision of record".to_string())?;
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
        "events-run" => {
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
        "DROP SCHEMA IF EXISTS \"{WRITE_SCHEMA}\" CASCADE;
CREATE SCHEMA \"{WRITE_SCHEMA}\";
CREATE TABLE \"{WRITE_SCHEMA}\".write_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid        uuid NOT NULL DEFAULT uuidv7(),
  name        varchar(255) NOT NULL,
  email       text,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  deleted_at  timestamptz,
  deleted_by  text
);
CREATE UNIQUE INDEX write_items_uuid_idx ON \"{WRITE_SCHEMA}\".write_items (uuid);
CREATE UNIQUE INDEX write_items_email_idx ON \"{WRITE_SCHEMA}\".write_items (email);
CREATE TABLE \"{WRITE_SCHEMA}\".write_items_audit (
  uuid        uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  entity_id   bigint NOT NULL,
  entity_uuid uuid NOT NULL,
  action      text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  changed_by  text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  delta       jsonb,
  changed_by_name text
);"
    );
    client
        .batch_execute(&ddl)
        .await
        .map_err(|e| bare_server_message(&e))
}

// ── projections ─────────────────────────────────────────────────────────────

fn instant_iso(t: &primebrick_dal_pg::time::OffsetDateTime) -> String {
    primebrick_core::instant_iso_millis(t)
}

/// Result-row projection — the entity-service row truth (contract:
/// golden/events): the svc layer hydrates timestamptz as PLAIN ISO strings
/// (never instant descriptors — that tagging belongs to driver-level table
/// projections, a different surface); version stays meta-tagged bigint.
fn describe_result_value(pg_type: Option<&str>, value: &Value) -> Value {
    match value {
        Value::Null => Value::Null,
        Value::Instant(t) => Value::string(instant_iso(t)),
        other => {
            let bigintish = matches!(pg_type, Some("int8") | Some("bigint"));
            if bigintish {
                match other {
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
            other.clone()
        }
    }
}

fn project_result(
    meta: &primebrick_dal_pg::executor::WriteEntityMeta,
    row: &OrderedObject,
) -> Value {
    let mut out = OrderedObject::new();
    for (key, value) in row.iter() {
        let pg_type = meta.by_name(key).map(|c| c.pg_type.as_str());
        out.insert(key, describe_result_value(pg_type, value));
    }
    Value::Object(out)
}

/// Wire-payload projection: everything inside the captured event TRAVELED
/// the ext-json wire — every integer-valued number revives as bigint on the
/// receiving side (the reference wire truth), so integers carry the bigint
/// descriptor here regardless of their origin column.
fn project_wire_value(value: &Value) -> Value {
    match value {
        Value::Null | Value::Bool(_) => value.clone(),
        Value::BigInt(i) => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(i.to_string())),
        ]),
        Value::Number(n) if n.fract() == 0.0 => Value::object([
            ("k".to_string(), Value::string("bigint")),
            ("v".to_string(), Value::string(format!("{}", *n as i64))),
        ]),
        Value::Decimal(d) => Value::object([
            ("k".to_string(), Value::string("decimal")),
            ("v".to_string(), Value::string(format!("{d}d"))),
        ]),
        Value::Instant(t) => Value::string(instant_iso(t)),
        Value::Array(items) => Value::Array(items.iter().map(project_wire_value).collect()),
        Value::Object(entries) => {
            let mut out = OrderedObject::new();
            for (k, v) in entries.iter() {
                out.insert(k, project_wire_value(v));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

/// Payload-deep projection with the emitted_at normalization: client-clock
/// volatile INDEPENDENT of server write stamps — ms collision is a coin flip
/// that would destabilize positional ts numbering. No contractual correlation
/// exists between the clocks (mirror of the TS fixture doctrine).
fn project_payload(node: &Value) -> Value {
    match node {
        Value::Object(entries) => {
            let mut out = OrderedObject::new();
            for (k, v) in entries.iter() {
                if k == "emitted_at" && v.as_str().is_some() {
                    out.insert(k, Value::string("<emitted-at>"));
                } else {
                    out.insert(k, project_payload(v));
                }
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(project_payload).collect()),
        other => project_wire_value(other),
    }
}

fn format_error(err: &DalError) -> (String, Value) {
    match (err.js_name, err.code) {
        (Some(js), code) => {
            let text = format!("{js}: {}", err.message);
            let code_v = match code {
                Some(c) => Value::string(c),
                None => Value::Null,
            };
            (text, code_v)
        }
        (None, Some(sqlstate)) => (format!("error: {}", err.message), Value::string(sqlstate)),
        (None, None) => (format!("Error: {}", err.message), Value::Null),
    }
}

// ── stream-side capture machinery ───────────────────────────────────────────

/// Poll stream message count until stable — never a fixed sleep.
async fn settle_events(js: &async_nats::jetstream::Context) -> Result<(), String> {
    let mut last: i64 = -1;
    let mut stable = 0;
    for _ in 0..100 {
        let n = match js.get_stream(ENTITY_EVENTS_STREAM).await {
            Ok(mut stream) => match stream.info().await {
                Ok(info) => info.state.messages as i64,
                Err(_) => 0,
            },
            Err(_) => 0,
        };
        if n == last {
            stable += 1;
            if stable >= 4 {
                return Ok(());
            }
        } else {
            stable = 0;
            last = n;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    Err("stream messages did not settle within 5s — fire-and-forget capture is non-deterministic".to_string())
}

/// Purge the fixture subject space — zero-residue doctrine on the shared broker.
async fn purge_fixture_events(js: &async_nats::jetstream::Context) {
    if let Ok(stream) = js.get_stream(ENTITY_EVENTS_STREAM).await {
        let _ = stream
            .purge()
            .filter(format!("events.{EVENTS_SERVICE_CODE}.>"))
            .await;
    }
}

/// Read back every message on the fixture subject space, unsealed.
async fn capture_fixture_events(
    js: &async_nats::jetstream::Context,
    provider: &MessageKeyProvider,
) -> Result<Vec<Value>, String> {
    let filter_subject = format!("events.{EVENTS_SERVICE_CODE}.>");
    // ephemeral consumer name — clock nanos + pid, never a shared durable.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let consumer_name = format!("spec-capture-{:x}{:x}", nanos & 0xffffff, std::process::id() & 0xff);
    let stream = js
        .get_stream(ENTITY_EVENTS_STREAM)
        .await
        .map_err(|e| format!("capture: stream missing: {e}"))?;
    let consumer: async_nats::jetstream::consumer::PullConsumer = stream
        .create_consumer(async_nats::jetstream::consumer::pull::Config {
            durable_name: Some(consumer_name.clone()),
            filter_subject: filter_subject.clone(),
            ack_policy: async_nats::jetstream::consumer::AckPolicy::None,
            ..Default::default()
        })
        .await
        .map_err(|e| format!("capture: consumer create: {e}"))?;

    let mut out: Vec<Value> = Vec::new();
    let capture_result: Result<(), String> = async {
        loop {
            let batch_result = consumer
                .fetch()
                .max_messages(20)
                .expires(std::time::Duration::from_millis(1500))
                .messages()
                .await;
            let mut batch = match batch_result {
                Ok(b) => b,
                Err(_) => break,
            };
            let mut count = 0usize;
            while let Some(msg) = batch.next().await {
                let msg = match msg {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                count += 1;
                let data_str = String::from_utf8(msg.payload.to_vec())
                    .map_err(|_| "capture: payload is not utf8".to_string())?;
                let parsed = ext_json_parse(&data_str)
                    .map_err(|e| format!("capture: envelope does not parse: {e}"))?;
                let tree = parsed
                    .as_object()
                    .ok_or_else(|| "capture: envelope is not an object".to_string())?;
                let numeric = |v: Option<&Value>| -> Option<i64> {
                    match v {
                        Some(Value::BigInt(i)) => i.to_string().parse().ok(),
                        Some(Value::Number(n)) => Some(*n as i64),
                        _ => None,
                    }
                };
                let envelope = MessageEnvelope {
                    enc: numeric(tree.get("enc")).ok_or_else(|| "capture: enc missing".to_string())?,
                    r#gen: numeric(tree.get("gen")).ok_or_else(|| "capture: gen missing".to_string())?,
                    iv: tree.get("iv").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    data: tree.get("data").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                };
                let opened = open_envelope(&envelope, |g| provider.key_for_generation(g).map(|k| k.to_vec()))
                    .map_err(|e| format!("capture: unseal failed: {e}"))?;
                let mut entry = OrderedObject::new();
                entry.insert("subject", Value::string(msg.subject.to_string()));
                entry.insert("payload", project_payload(&opened.payload));
                out.push(Value::Object(entry));
            }
            if count < 20 {
                break;
            }
        }
        Ok(())
    }
    .await;

    let _ = stream.delete_consumer(&consumer_name).await;
    capture_result?;

    // deterministic report order — subjects sort lexicographically, exactly
    // like the python capture.
    out.sort_by(|a, b| {
        let sa = a
            .as_object()
            .and_then(|o| o.get("subject"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let sb = b
            .as_object()
            .and_then(|o| o.get("subject"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        sa.cmp(&sb)
    });
    Ok(out)
}

// ── the scenario ────────────────────────────────────────────────────────────

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_schema(client).await?;
    let nats_url = std::env::var("NATS_URL").unwrap_or_else(|_| EVENTS_NATS_URL_DEFAULT.to_string());
    let nc = async_nats::connect(&nats_url)
        .await
        .map_err(|e| format!("nats connect {nats_url}: {e}"))?;
    let js = async_nats::jetstream::new(nc.clone());

    let outcome = async {
        if let Some(Value::Array(stmts)) = obj_get(input, "arrange").and_then(|a| obj_get(a, "sql")) {
            for stmt in stmts.clone() {
                if let Some(text) = stmt.as_str() {
                    let sql = text.replace("__SCHEMA__", WRITE_SCHEMA);
                    client
                        .batch_execute(&sql)
                        .await
                        .map_err(|e| bare_server_message(&e))?;
                }
            }
        }
        purge_fixture_events(&js).await;

        let provider = MessageKeyProvider::new(
        Box::new(|| {
            Box::pin(async {
                Some(MessageKeyMaterial {
                    generation: 1,
                    generations: vec![("1".to_string(), FIXTURE_PART_B.to_string())],
                })
            })
        }),
        MESSAGE_KEY_PART_A,
        std::time::Duration::from_millis(500),
    );
        provider.refresh().await;
        ensure_entity_events_stream(&js).await?;

        let op = obj_get(input, "op").ok_or("missing op")?;
        let kind = obj_get(op, "kind").and_then(|v| v.as_str()).unwrap_or("");
        let payload = obj_get(op, "payload")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        let actor = obj_get(op, "actor").and_then(|v| v.as_str()).unwrap_or("");

        let with_port = !matches!(obj_get(op, "withPort"), Some(Value::Bool(false)));
        let port = if with_port {
            Some(make_nats_entity_event_port(js.clone(), &provider, EVENTS_SERVICE_CODE))
        } else {
            None
        };
        let meta = write_meta_from_entity(&WriteItemEntity::META);
        // the parallel type resolves the actor per-call through a supplier —
        // mirror of the python reference callable-or-value anatomy (RS-W60:
        // the port dropped it at birth, the repair restores it). The harness
        // actor is scenario-fixed, so the supplier returns the same value at
        // every resolution.
        let actor_owned = actor.to_string();
        let svc = EntityService::new(
            client,
            &meta,
            move || actor_owned.clone(),
            port.as_ref().map(|p| p as &dyn primebrick_dal_pg::entity_events::EntityEventPort),
            "write_item",
        );

        let result: Result<OrderedObject, DalError> = match kind {
            "create" => svc.create(&payload).await,
            "update" => {
                let uuid_value = payload
                    .get("uuid")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                svc.update(&uuid_value, &payload).await
            }
            "delete" => {
                let uuid_value = payload
                    .get("uuid")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                svc.delete(&uuid_value, payload.get("version")).await
            }
            "restore" => {
                let uuid_value = payload
                    .get("uuid")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                svc.restore(&uuid_value, payload.get("version")).await
            }
            other => return Err(format!("unknown op kind {other}")),
        };

        match result {
            Ok(row) => {
                settle_events(&js).await?;
                let events = capture_fixture_events(&js, &provider).await?;
                purge_fixture_events(&js).await;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("returned")),
                    ("result".to_string(), project_result(&meta, &row)),
                    ("events".to_string(), Value::Array(events)),
                ]))
            }
            Err(err) => {
                let (text, code) = format_error(&err);
                let _ = settle_events(&js).await;
                let events = capture_fixture_events(&js, &provider).await.unwrap_or_default();
                purge_fixture_events(&js).await;
                Ok(Value::object([
                    ("kind".to_string(), Value::string("thrown")),
                    ("error".to_string(), Value::string(text)),
                    ("error_code".to_string(), code),
                    ("events".to_string(), Value::Array(events)),
                ]))
            }
        }
    }
    .await;

    // leave no residue in the shared dev database — cleanup always
    let _ = client
        .batch_execute(&format!("DROP SCHEMA IF EXISTS \"{WRITE_SCHEMA}\" CASCADE"))
        .await;
    let _ = nc.drain().await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("events-outcome")),
        ("v".to_string(), outcome),
    ]))
}
