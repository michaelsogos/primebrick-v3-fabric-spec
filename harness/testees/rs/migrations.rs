//! migration-outcomes conformance adapter — protocol translation only, zero
//! reimplementation. Implements the migrations-run scenario contract of
//! harness/testee-protocol.md natively, as the protocol mandates: reset the
//! fixture schema, seed config when declared, materialize patch bytes
//! verbatim, sign the manifest with a throwaway ed25519 keypair
//! (scaffolding), execute the measured run through the REAL Rust migration
//! engine on the live PG, report the raw captured outcome — never mask the
//! tmp path, never judge.
//!
//! Async discipline: tokio-postgres is async, the composite protocol loop is
//! sync — the adapter owns one current-thread runtime lazily and block_on's
//! each scenario. The connection is per-process, exactly like the python
//! testee's.
//!
//! Outcome key order is contract (the runner's deepEqual is
//! order-sensitive): projections are built in the exact golden key order.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use primebrick_core::Value;
use primebrick_dal_pg::migrations::engine::{
    MigrationOptions, bare_server_message, normalize_patch_eol, run_migrations, sha256_hex,
};
use primebrick_dal_pg::migrations::manifest::{generate_keypair, sign_manifest};

const MIG_SCHEMA: &str = "fabric_spec_mig";
const MIG_ACTOR: &str = "fixture-actor";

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
                // connection driver — errors surface on the next query, never here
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
        "migrations-run" => {
            let live = live()?;
            live.runtime.block_on(execute_scenario(&live.client, input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

async fn reset_mig_schema(client: &tokio_postgres::Client) {
    let sql = format!("DROP SCHEMA IF EXISTS \"{MIG_SCHEMA}\" CASCADE");
    let _ = client.batch_execute(&sql).await;
}

async fn project_registry(client: &tokio_postgres::Client) -> Value {
    let sql = format!(
        "SELECT patch_name, status, attempts, atomic, error FROM \"{MIG_SCHEMA}\".primebrick_database_patches ORDER BY patch_name"
    );
    let rows = match client.query(&sql, &[]).await {
        Ok(rows) => rows,
        Err(_) => return Value::Array(Vec::new()),
    };
    let mut out = Vec::new();
    for row in rows {
        let patch_name: String = row.get(0);
        let status: String = row.get(1);
        let attempts: i32 = row.get(2);
        let atomic: bool = row.get(3);
        let error: Option<String> = row.get(4);
        let mut entries = vec![
            ("patch_name".to_string(), Value::string(patch_name)),
            ("status".to_string(), Value::string(status)),
            ("attempts".to_string(), Value::Number(attempts as f64)),
            ("atomic".to_string(), Value::Bool(atomic)),
        ];
        if let Some(e) = error {
            if !e.is_empty() {
                entries.push(("error".to_string(), Value::string(e)));
            }
        }
        out.push(Value::Object(entries.into_iter().collect()));
    }
    Value::Array(out)
}

fn project_result(res: &primebrick_dal_pg::migrations::engine::MigrationRunResult) -> Value {
    let failed: Vec<Value> = res
        .failed
        .iter()
        .map(|(name, error)| {
            Value::object([
                ("patch_name".to_string(), Value::string(name)),
                ("error".to_string(), Value::string(error)),
            ])
        })
        .collect();
    let mut entries = vec![
        ("mode".to_string(), Value::string(&res.mode)),
        ("degraded".to_string(), Value::Bool(res.degraded)),
        (
            "applied".to_string(),
            Value::Array(res.applied.iter().map(Value::string).collect()),
        ),
        ("failed".to_string(), Value::Array(failed)),
        (
            "pendingReview".to_string(),
            Value::Array(res.pending_review.iter().map(Value::string).collect()),
        ),
        (
            "skipped".to_string(),
            Value::Array(res.skipped.iter().map(Value::string).collect()),
        ),
        (
            "securityEvents".to_string(),
            Value::Array(res.security_events.iter().map(Value::string).collect()),
        ),
    ];
    if let Some(next) = &res.next_mode {
        entries.push(("nextMode".to_string(), Value::string(next)));
    }
    Value::Object(entries.into_iter().collect())
}

fn make_tempdir() -> Result<PathBuf, String> {
    // fabric-mig-<hex> — the shape the runner's mask rule expects; the value
    // is volatile by contract, never asserted
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos() as u64 ^ d.as_secs());
    let pid = std::process::id() as u64;
    for attempt in 0..100u64 {
        let dir = std::env::temp_dir().join(format!("fabric-mig-{nanos:x}{pid:x}{attempt:x}"));
        if std::fs::create_dir(&dir).is_ok() {
            return Ok(dir);
        }
    }
    Err("could not create the fabric-mig tempdir".to_string())
}

fn obj_str<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    obj_get(v, key).and_then(|x| x.as_str())
}

fn materialize_run(spec: &Value, directory: &Path, patches_dir: &Path, priv_key: &str, pub_key: &str) -> Result<(), String> {
    // patch files byte-verbatim — always the `sql` content, never signed_sql
    let empty = Vec::new();
    let patches = match obj_get(spec, "patches") {
        Some(Value::Array(items)) => items.clone(),
        _ => empty,
    };
    for p in &patches {
        let name = obj_str(p, "name").unwrap_or("");
        let sql = obj_str(p, "sql").unwrap_or("");
        let path = patches_dir.join(format!("{name}.sql"));
        let mut fh = std::fs::File::create(&path).map_err(|e| e.to_string())?;
        fh.write_all(sql.as_bytes()).map_err(|e| e.to_string())?;
    }
    if obj_str(spec, "manifest") == Some("valid") {
        let mut patch_entries = primebrick_core::OrderedObject::new();
        for p in &patches {
            let name = obj_str(p, "name").unwrap_or("");
            let signed = obj_str(p, "signed_sql").unwrap_or_else(|| obj_str(p, "sql").unwrap_or(""));
            patch_entries.insert(
                name,
                Value::string(sha256_hex(&normalize_patch_eol(signed))),
            );
        }
        let manifest = Value::object([
            ("version".to_string(), Value::Number(1.0)),
            ("key_id".to_string(), Value::string("fixture-release-key")),
            ("issued_at".to_string(), Value::string("2025-01-01T00:00:00.000Z")),
            ("patches".to_string(), Value::Object(patch_entries)),
        ]);
        let signed = sign_manifest(&manifest, priv_key).map_err(|e| e.message)?;
        write_json_pretty(&directory.join("MANIFEST.json"), &signed)?;
        let keys = Value::Array(vec![Value::object([
            ("key_id".to_string(), Value::string("fixture-release-key")),
            ("algo".to_string(), Value::string("ed25519")),
            ("public_key".to_string(), Value::string(pub_key)),
            ("trust".to_string(), Value::string("release")),
        ])]);
        write_json_compact(&directory.join("keys.json"), &keys)?;
    } else {
        for fname in ["MANIFEST.json", "keys.json"] {
            let fp = directory.join(fname);
            if fp.exists() {
                let _ = std::fs::remove_file(fp);
            }
        }
    }
    Ok(())
}

fn write_json_pretty(path: &Path, value: &Value) -> Result<(), String> {
    // json.dump(indent=2) equivalent — the exact bytes never matter (the
    // engine re-canonicalizes what it parses); readable diffs do
    let text = pretty(value, 0);
    std::fs::write(path, text).map_err(|e| e.to_string())
}

fn write_json_compact(path: &Path, value: &Value) -> Result<(), String> {
    std::fs::write(path, primebrick_core::ext_json_stringify(value, None)).map_err(|e| e.to_string())
}

fn pretty(value: &Value, depth: usize) -> String {
    let pad = "  ".repeat(depth + 1);
    let close_pad = "  ".repeat(depth);
    match value {
        Value::Object(entries) => {
            if entries.is_empty() {
                return "{}".to_string();
            }
            let mut out = String::from("{\n");
            for (i, (k, v)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad);
                out.push_str(&primebrick_core::ext_json_stringify(&Value::string(k), None));
                out.push_str(": ");
                out.push_str(&pretty(v, depth + 1));
            }
            out.push('\n');
            out.push_str(&close_pad);
            out.push('}');
            out
        }
        Value::Array(items) => {
            if items.is_empty() {
                return "[]".to_string();
            }
            let mut out = String::from("[\n");
            for (i, v) in items.iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad);
                out.push_str(&pretty(v, depth + 1));
            }
            out.push('\n');
            out.push_str(&close_pad);
            out.push(']');
            out
        }
        other => primebrick_core::ext_json_stringify(other, None),
    }
}

async fn execute_run(
    client: &tokio_postgres::Client,
    spec: &Value,
    _directory: &Path,
    patches_dir: &Path,
) -> Result<Value, String> {
    let first_boot = matches!(obj_get(spec, "options").and_then(|o| obj_get(o, "firstBoot")), Some(Value::Bool(true)));
    let approved: Vec<String> = match obj_get(spec, "options").and_then(|o| obj_get(o, "approvedReviews")) {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    };
    let opts = MigrationOptions {
        schema: MIG_SCHEMA,
        patches_dir,
        db_meta_dir: None,
        allowed_trust: vec!["release"],
        approved_reviews: approved,
        first_boot,
        actor: Some(MIG_ACTOR),
        lock_wait_ms: 30_000,
    };
    let registry = project_registry(client);
    match run_migrations(client, &opts).await {
        Ok(res) => {
            let result = project_result(&res);
            let registry = registry.await;
            Ok(Value::object([
                ("kind".to_string(), Value::string("returned")),
                ("result".to_string(), result),
                ("registry".to_string(), registry),
            ]))
        }
        Err(message) => {
            let registry = registry.await;
            Ok(Value::object([
                ("kind".to_string(), Value::string("thrown")),
                ("error".to_string(), Value::string(message)),
                ("registry".to_string(), registry),
            ]))
        }
    }
}

async fn execute_scenario(client: &tokio_postgres::Client, input: &Value) -> Result<Value, String> {
    reset_mig_schema(client).await;
    if obj_str(input, "seed_config_mode") == Some("check") {
        client
            .batch_execute(&format!("CREATE SCHEMA IF NOT EXISTS \"{MIG_SCHEMA}\""))
            .await
            .map_err(|e| bare_server_message(&e))?;
        client
            .batch_execute(&format!(
                "CREATE TABLE \"{MIG_SCHEMA}\".config_entries (key text PRIMARY KEY, value text NOT NULL)"
            ))
            .await
            .map_err(|e| bare_server_message(&e))?;
        client
            .batch_execute(&format!(
                "INSERT INTO \"{MIG_SCHEMA}\".config_entries (key, value) VALUES ('db_migration.mode', 'check')"
            ))
            .await
            .map_err(|e| bare_server_message(&e))?;
    }
    let directory = make_tempdir()?;
    let patches_dir = directory.join("patches");
    std::fs::create_dir_all(&patches_dir).map_err(|e| e.to_string())?;
    // FIXTURE-FAKE scaffolding: per-scenario ed25519 keypair, never captured
    let (pub_key, priv_key) = generate_keypair().map_err(|e| e.message)?;

    let outcome = async {
        let steps = match obj_get(input, "scenario") {
            Some(Value::Array(items)) => items.clone(),
            _ => return Err("scenario must be an array".to_string()),
        };
        if steps.is_empty() {
            return Err("scenario is empty".to_string());
        }
        for spec in &steps[..steps.len() - 1] {
            materialize_run(spec, &directory, &patches_dir, &priv_key, &pub_key)?;
            // arrangement — outcome discarded
            let _ = execute_run(client, spec, &directory, &patches_dir).await?;
        }
        let measured = &steps[steps.len() - 1];
        materialize_run(measured, &directory, &patches_dir, &priv_key, &pub_key)?;
        execute_run(client, measured, &directory, &patches_dir).await
    }
    .await;

    // leave no residue in the shared dev database — cleanup always, whatever happened
    let _ = std::fs::remove_dir_all(&directory);
    reset_mig_schema(client).await;

    let outcome = outcome?;
    Ok(Value::object([
        ("k".to_string(), Value::string("migration-outcome")),
        ("v".to_string(), outcome),
    ]))
}
