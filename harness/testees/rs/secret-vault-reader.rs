//! secret-vault-reader rs adapter — REAL reader over live PG.
//!
//! Write-path doctrine: reset schema, arrange rows, execute the real
//! SecretVaultReader through the tokio-postgres-backed SqlVaultPoolPort.
//! The integration case feeds the real RS-W31 MessageKeyProvider exactly
//! like the boot wiring one-liner of the reference fixture.

use std::sync::OnceLock;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use primebrick_core::Value;
use primebrick_sdk::message_key_provider::MessageKeyProvider;
use primebrick_sdk::secret_vault::{
    SecretVaultReader, SqlVaultPoolPort, VaultGenerationRow, VaultSecretRef,
};

const VAULT_SCHEMA: &str = "fabric_spec_vault";
const PART_A: &str = "fixture-part-a";
const GEN1: &str = "FIXTURE-FAKE-part-b-gen-1";
const GEN2: &str = "FIXTURE-FAKE-part-b-gen-2";

fn vault_ref() -> VaultSecretRef {
    VaultSecretRef {
        scope: "global".to_string(),
        name: "service_message_key_material".to_string(),
    }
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
                .map_err(|e| e.to_string())?;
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

/// Structural port over tokio-postgres — the adapter the owning DAL supplies
/// in production, here bound to the live fixture client.
struct PgVaultPool {
    client: &'static tokio_postgres::Client,
}

impl SqlVaultPoolPort for PgVaultPool {
    async fn query_generations(
        &self,
        qualified_table: &str,
        scope: &str,
        name: &str,
    ) -> Result<Vec<VaultGenerationRow>, String> {
        let rows = self
            .client
            .query(
                &format!(
                    "SELECT generation, material FROM {qualified_table} WHERE scope = $1 AND name = $2 ORDER BY generation DESC"
                ),
                &[&scope, &name],
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(rows
            .iter()
            .map(|r| VaultGenerationRow {
                generation: r.get::<_, i64>(0),
                material: r.get::<_, String>(1),
            })
            .collect())
    }
}

async fn reset_vault_schema(client: &tokio_postgres::Client) -> Result<(), String> {
    client
        .batch_execute(&format!(
            "DROP SCHEMA IF EXISTS \"{VAULT_SCHEMA}\" CASCADE;
             CREATE SCHEMA \"{VAULT_SCHEMA}\";
             CREATE TABLE \"{VAULT_SCHEMA}\".secret_vault_generations (
               scope         text NOT NULL,
               name          text NOT NULL,
               generation    bigint NOT NULL,
               material      text NOT NULL,
               rotated_at    timestamptz NOT NULL DEFAULT now(),
               crypto_scheme text NOT NULL DEFAULT 'raw-v1',
               PRIMARY KEY (scope, name, generation)
             )"
        ))
        .await
        .map_err(|e| e.to_string())
}

async fn insert_row(
    client: &tokio_postgres::Client,
    scope: &str,
    name: &str,
    generation: i64,
    material: &str,
) -> Result<(), String> {
    client
        .execute(
            &format!(
                "INSERT INTO \"{VAULT_SCHEMA}\".secret_vault_generations (scope, name, generation, material) VALUES ($1, $2, $3, $4)"
            ),
            &[&scope, &name, &generation, &material],
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn generations_outcome(gens: Option<primebrick_sdk::secret_vault::VaultGenerations>) -> Value {
    match gens {
        None => Value::Null,
        Some(g) => {
            let mut gen_obj = primebrick_core::OrderedObject::new();
            for (k, v) in g.generations {
                gen_obj.insert(k, Value::string(v));
            }
            Value::object([
                ("generation".to_string(), Value::bigint(g.generation)),
                ("generations".to_string(), Value::Object(gen_obj)),
            ])
        }
    }
}

async fn execute_scenario(scenario: &str) -> Result<Value, String> {
    if scenario == "invalid-schema-throws" {
        let pool = PgVaultPool { client: &live()?.client };
        return Ok(match SecretVaultReader::new(pool, "bad;drop") {
            Ok(_) => Value::object([("threw".to_string(), Value::Bool(false))]),
            Err(message) => Value::object([
                ("threw".to_string(), Value::Bool(true)),
                ("error_message".to_string(), Value::string(message)),
            ]),
        });
    }

    let client = &live()?.client;
    reset_vault_schema(client).await?;

    match scenario {
        "read-window-two-generations" | "reader-feeds-message-key-provider" => {
            // inverse insertion order — the ORDER BY DESC is what makes
            // row[0] the max generation.
            insert_row(client, "global", "service_message_key_material", 2, GEN2).await?;
            insert_row(client, "global", "service_message_key_material", 1, GEN1).await?;
        }
        "read-single-generation" => {
            insert_row(client, "global", "service_message_key_material", 1, GEN1).await?;
        }
        "unknown-ref-returns-null" => {
            insert_row(client, "other-scope", "other_name", 1, GEN1).await?;
        }
        "empty-vault-returns-null" => {}
        other => return Err(format!("unknown scenario {other}")),
    }

    let pool = PgVaultPool { client };
    let reader = SecretVaultReader::new(pool, VAULT_SCHEMA)
        .map_err(|e| format!("reader construction failed on a valid schema: {e}"))?;

    if scenario == "reader-feeds-message-key-provider" {
        // exact boot wiring one-liner: provider fed by the direct-DAL reader.
        let read_result = reader.read_generations(&vault_ref()).await?;
        let material_holder = std::sync::Arc::new(std::sync::Mutex::new(read_result));
        let reader_material = std::sync::Arc::clone(&material_holder);
        let provider_reader = Box::new(move || {
            let m = std::sync::Arc::clone(&reader_material);
            Box::pin(async move {
                m.lock().ok().and_then(|guard| {
                    guard.as_ref().map(|g| primebrick_sdk::message_key_provider::MessageKeyMaterial {
                        generation: g.generation,
                        generations: g.generations.clone(),
                    })
                })
            })
                as std::pin::Pin<
                    Box<dyn std::future::Future<Output = Option<primebrick_sdk::message_key_provider::MessageKeyMaterial>> + Send>,
                >
        });
        let provider = MessageKeyProvider::new(provider_reader, PART_A, std::time::Duration::from_millis(60_000));
        provider.refresh().await;
        let current = provider.current_key();
        return Ok(Value::object([
            ("ready".to_string(), Value::Bool(provider.ready())),
            (
                "generation".to_string(),
                match current {
                    Some((_, g)) => Value::bigint(g),
                    None => Value::Null,
                },
            ),
            (
                "key".to_string(),
                match current {
                    Some((k, _)) => Value::string(URL_SAFE_NO_PAD.encode(k)),
                    None => Value::Null,
                },
            ),
        ]));
    }

    let outcome = reader.read_generations(&vault_ref()).await?;
    Ok(Value::object([("outcome".to_string(), generations_outcome(outcome))]))
}

fn execute_op(input: &Value) -> Result<Value, String> {
    let scenario = input
        .as_object()
        .and_then(|o| o.get("scenario"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let live = live()?;
    let v = live.runtime.block_on(execute_scenario(&scenario))?;
    Ok(Value::object([
        ("k".to_string(), Value::string("secret-vault-reader-outcome")),
        ("v".to_string(), v),
    ]))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "secret-vault-reader-run" => execute_op(input),
        other => Err(format!("unknown op '{other}'")),
    }
}
