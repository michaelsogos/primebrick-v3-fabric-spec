//! boot-entry mode — the boot-orchestration fixture service subprocess.
//!
//! Mirror of `tools/fixtures/boot-orchestration/boot-entry.ts`: runs the REAL
//! rust createMicroservice with scripted consumer ports, probes the live HTTP
//! surface, prints one `BOOT-OUTCOME:<json>` line. Never shipped — harness
//! tooling. The composite binary enters this mode when argv[1] is the
//! `--boot-entry` sentinel; every input rides process env exactly like the
//! reference fixture.

use std::sync::{Arc, Mutex};

use primebrick_core::{OrderedObject, Value, ext_json_stringify};
use primebrick_sdk::config_loader::ConfigRepositoryPort;
use primebrick_sdk::create_microservice::{
    BootRouteSurface, MigrationEnginePort, MigrationRunOutcome, MicroserviceOptions,
    create_microservice,
};
use primebrick_sdk::http_server::RouteHandler;
use primebrick_sdk::secret_vault::{SqlVaultPoolPort, VaultGenerationRow};
use primebrick_sdk::service_registrar::publish_ephemeral_lossy;

const FIXTURE_PART_B: &str = "FIXTURE-FAKE-parteB-lifecycle-surface";
const FIXTURE_PART_B_GEN2: &str = "FIXTURE-FAKE-parteB-gen2-vault-hint";

// ── trace ───────────────────────────────────────────────────────────────────

fn mark(trace_file: &str, m: &str) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(trace_file)
    {
        let line = format!("{}\n", ext_json_stringify(&Value::string(m), None));
        let _ = f.write_all(line.as_bytes());
    }
}

// ── scripted vault pool ─────────────────────────────────────────────────────

struct VaultState {
    generation: i64,
    reads: i64,
}

struct ScriptedVaultPool {
    state: Arc<Mutex<VaultState>>,
    no_vault: bool,
}

impl SqlVaultPoolPort for ScriptedVaultPool {
    async fn query_generations(
        &self,
        qualified_table: &str,
        _scope: &str,
        _name: &str,
    ) -> Result<Vec<VaultGenerationRow>, String> {
        if !qualified_table.contains("secret_vault_generations") {
            return Ok(vec![]);
        }
        if self.no_vault {
            return Ok(vec![]);
        }
        let mut guard = self.state.lock().map_err(|_| "vault state poisoned")?;
        guard.reads += 1;
        let generation = guard.generation;
        let material = if generation == 1 {
            FIXTURE_PART_B
        } else {
            FIXTURE_PART_B_GEN2
        };
        Ok(vec![VaultGenerationRow {
            generation,
            material: material.to_string(),
        }])
    }
}

// ── scripted migration engine ───────────────────────────────────────────────

struct ScriptedMigrationEngine {
    trace_file: String,
    scenario: String,
    runs: Arc<Mutex<i64>>,
    healthy: Arc<Mutex<bool>>,
}

impl MigrationEnginePort for ScriptedMigrationEngine {
    async fn run_migrations(&self) -> Result<MigrationRunOutcome, String> {
        let count = {
            let mut guard = self.runs.lock().map_err(|_| "runs poisoned")?;
            *guard += 1;
            *guard
        };
        mark(&self.trace_file, &format!("migration:run#{count}"));
        // remediation scenario: fail the boot run, heal at the first recovery rerun
        if self.scenario == "remediation" && count >= 2 {
            if let Ok(mut healthy) = self.healthy.lock() {
                *healthy = true;
            }
        }
        let healthy = self.healthy.lock().map(|g| *g).unwrap_or(true);
        Ok(if healthy {
            MigrationRunOutcome {
                degraded: false,
                first_error: None,
            }
        } else {
            MigrationRunOutcome {
                degraded: true,
                first_error: Some("fixture-critical-failure".to_string()),
            }
        })
    }

    async fn retry_failed_patches(&self, _schema: &str, _actor: &str) -> Result<i64, String> {
        mark(&self.trace_file, "migration:retry-failed");
        if self.scenario == "remediation"
            && let Ok(mut healthy) = self.healthy.lock()
        {
            *healthy = true;
        }
        Ok(1)
    }
}

// ── scripted config repository ──────────────────────────────────────────────

struct ScriptedConfigRepo {
    trace_file: String,
    nats_url: String,
    base_url: String,
    port: u16,
}

impl ConfigRepositoryPort for ScriptedConfigRepo {
    async fn find_all(&self) -> Result<Vec<primebrick_sdk::config_loader::ConfigRow>, String> {
        mark(&self.trace_file, "config:findAll");
        Ok(vec![
            row("nats_url", &self.nats_url),
            row("service_base_url", &self.base_url),
            row("be_base_url", "http://127.0.0.1:39999"),
            row("http_port", &self.port.to_string()),
        ])
    }
}

fn row(key: &str, value: &str) -> primebrick_sdk::config_loader::ConfigRow {
    primebrick_sdk::config_loader::ConfigRow {
        key: key.to_string(),
        value: Some(value.to_string()),
    }
}

// ── ping route — the domain-traffic probe surface ───────────────────────────

fn ping_handler() -> RouteHandler {
    Arc::new(|req, res| {
        Box::pin(async move {
            let prefix = "/api/v1/actions/fixture-ping/";
            if req.method == "GET"
                && req.path.starts_with(prefix)
                && let Some(code) = req.path.strip_prefix(prefix)
                && !code.is_empty()
                && !code.contains('/')
            {
                let mut res = res;
                let body = ext_json_stringify(
                    &Value::object([("pong".to_string(), Value::string(code))]),
                    None,
                );
                res.write_head(200, &[("content-type", "application/json")]);
                res.end(body.as_bytes());
                return Ok((res, true));
            }
            Ok((res, false))
        })
    })
}

// ── HTTP probe — raw TCP, the http-server-boot precedent ────────────────────

async fn probe(port: u16, path: &str) -> Value {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let result = async {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        let request = format!(
            "GET {path} HTTP/1.1\r\nhost: 127.0.0.1:{port}\r\nconnection: close\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).await.ok()?;
        let mut buf = Vec::new();
        stream.read_to_end(&mut buf).await.ok()?;
        let text = String::from_utf8_lossy(&buf).to_string();
        Some(text)
    }
    .await;
    let Some(raw) = result else {
        return Value::object([
            ("status".to_string(), Value::Number(0.0)),
            ("content_type".to_string(), Value::Null),
            ("body".to_string(), Value::string("probe-error: connect failed")),
        ]);
    };
    let mut parts = raw.splitn(2, "\r\n\r\n");
    let head = parts.next().unwrap_or("");
    let body_text = parts.next().unwrap_or("").to_string();
    let status: i64 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let content_type = head
        .lines()
        .find_map(|l| {
            let (name, value) = l.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-type") {
                Some(value.trim().to_string())
            } else {
                None
            }
        })
        .map(Value::string)
        .unwrap_or(Value::Null);
    // body parse: ext-json first (the fabric codec), raw text fallback.
    let body = primebrick_core::ext_json_parse(body_text.trim())
        .unwrap_or_else(|_| Value::string(body_text.trim_end()));
    Value::object([
        ("status".to_string(), Value::Number(status as f64)),
        ("content_type".to_string(), content_type),
        ("body".to_string(), body),
    ])
}

// ── the fixture service main flow ───────────────────────────────────────────

pub fn run() -> i32 {
    let scenario = std::env::var("BOOT_SCENARIO").unwrap_or_else(|_| "boot-happy".to_string());
    let port: u16 = std::env::var("BOOT_HTTP_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(39881);
    let nats_url = std::env::var("BOOT_NATS_URL").unwrap_or_else(|_| "nats://127.0.0.1:4229".to_string());
    let trace_file = std::env::var("BOOT_TRACE_FILE").unwrap_or_else(|_| format!("trace-{port}.jsonl"));
    let _ = std::fs::remove_file(&trace_file);

    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("boot-entry runtime build failed: {e}");
            return 1;
        }
    };
    runtime.block_on(async move {
        fixture_main(&scenario, port, &nats_url, &trace_file).await;
    });
    0
}

async fn fixture_main(scenario: &str, port: u16, nats_url: &str, trace_file: &str) {
    let base_url = format!("http://127.0.0.1:{port}");
    let use_db_patches = scenario == "degraded" || scenario == "remediation";
    let vault_state = Arc::new(Mutex::new(VaultState {
        generation: 1,
        reads: 0,
    }));
    let migration_healthy = Arc::new(Mutex::new(scenario != "degraded" && scenario != "remediation"));
    let migration_runs = Arc::new(Mutex::new(0i64));
    let onready_count = Arc::new(Mutex::new(0i64));

    let trace_init = trace_file.to_string();
    let trace_close = trace_file.to_string();
    let trace_auth = trace_file.to_string();
    let trace_ready = trace_file.to_string();

    let engine = if use_db_patches {
        Some(ScriptedMigrationEngine {
            trace_file: trace_file.to_string(),
            scenario: scenario.to_string(),
            runs: Arc::clone(&migration_runs),
            healthy: Arc::clone(&migration_healthy),
        })
    } else {
        None
    };

    // the migration engine type must be uniform across scenarios — Option<E>
    // in the options struct; scenarios without db_patches use the same type
    // behind a never-taken branch. The scripted engine is cheap to construct.
    let engine = engine.or(Some(ScriptedMigrationEngine {
        trace_file: trace_file.to_string(),
        scenario: scenario.to_string(),
        runs: Arc::clone(&migration_runs),
        healthy: Arc::clone(&migration_healthy),
    }));

    let onready_for_closure = Arc::clone(&onready_count);
    let onready_count_read = Arc::clone(&onready_count);

    let branded = scenario != "unbranded";
    let options = MicroserviceOptions {
        service_name: "bootfixture".to_string(),
        service_display_name: "Boot Fixture".to_string(),
        service_description: "boot-orchestration conformance fixture".to_string(),
        icon: "exec-start".to_string(),
        icon_type: "icon".to_string(),
        schemas: vec!["bootfixture".to_string()],
        part_of: "system".to_string(),
        nav: Value::Null,
        service_version: "1.0.0".to_string(),
        init_dal: Box::new(move || {
            mark(&trace_init, "dal:init");
        }),
        dal_close: Arc::new(move || {
            let trace_close = trace_close.clone();
            Box::pin(async move {
                mark(&trace_close, "dal:close");
            })
        }),
        vault_pool: ScriptedVaultPool {
            state: Arc::clone(&vault_state),
            no_vault: scenario == "no-vault",
        },
        config_repo: ScriptedConfigRepo {
            trace_file: trace_file.to_string(),
            nats_url: nats_url.to_string(),
            base_url: base_url.clone(),
            port,
        },
        auth_load: Arc::new(move || {
            let trace_auth = trace_auth.clone();
            Box::pin(async move {
                mark(&trace_auth, "auth:load");
                Ok(())
            })
        }),
        health_ping: Arc::new(move || Box::pin(async move { true })),
        route_surface: BootRouteSurface {
            handler: ping_handler(),
            entity_names: vec!["fixture_item".to_string()],
            factory_branded: branded,
            nav_decls: vec![],
        },
        endpoints: vec![("ping".to_string(), "/api/v1/actions/fixture-ping/abc".to_string())],
        internal_provenance: "off".to_string(),
        migration_engine: if use_db_patches { engine } else { None },
        on_ready: Some(Arc::new(move || {
            let trace_ready = trace_ready.clone();
            let onready_for_closure = Arc::clone(&onready_for_closure);
            Box::pin(async move {
                let count = {
                    let mut guard = onready_for_closure.lock().expect("onready poisoned");
                    *guard += 1;
                    *guard
                };
                mark(&trace_ready, &format!("onready#{count}"));
            })
        })),
    };

    let boot = create_microservice(options).await;
    let mut boot_error: Option<String> = None;
    let mut ctx = None;
    match boot {
        Ok(context) => ctx = Some(context),
        Err(e) => boot_error = Some(e),
    }

    // probes — the live HTTP surface, exactly like the reference fixture.
    let mut probes = OrderedObject::new();
    if boot_error.is_none() {
        probes.insert("health", probe(port, "/health").await);
        if scenario != "remediation" {
            probes.insert(
                "ping_initial",
                probe(port, "/api/v1/actions/fixture-ping/abc").await,
            );
        }
        if scenario == "remediation" {
            // first heartbeat is immediate-first — the auto-recovery tick flips
            // the gate without any 30s wait. Poll briefly for the reopened gate.
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(8000);
            let mut final_probe = Value::Null;
            loop {
                let p = probe(port, "/api/v1/actions/fixture-ping/abc").await;
                let is_503 = p
                    .as_object()
                    .and_then(|o| o.get("status"))
                    .map(|s| matches!(s, Value::Number(n) if *n == 503.0))
                    .unwrap_or(false);
                final_probe = p;
                if !is_503 || std::time::Instant::now() > deadline {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
            probes.insert("ping_after_recovery", final_probe);
        }
    }

    // vault-rotation-hint measurement — flip the direct-DAL truth, publish the
    // metadata-only hint exactly as the platform writer does (never in the
    // loss scenario), measure re-reads and the probe frame generation.
    if boot_error.is_none() && scenario.starts_with("vault-hint") {
        if let (Some(nc), Some(ctx)) = (
            async_nats::connect(nats_url).await.ok(),
            ctx.as_ref(),
        ) {
            // the frames seal through the BOOT provider — the same window the
            // hint subscription refreshes; the generation tag on the wire is
            // the boot truth, never a fixture-side parallel provider.
            let provider = Arc::clone(&ctx.key_provider);
            let reads_baseline = vault_state.lock().map(|g| g.reads).unwrap_or(0);
            if let Ok(mut guard) = vault_state.lock() {
                guard.generation = 2;
            }
            let hint: Option<Value> = match scenario {
                "vault-hint-matching" => Some(hint_payload("global", "service_message_key_material")),
                "vault-hint-foreign-scope" => {
                    Some(hint_payload("service:bootfixture", "service_message_key_material"))
                }
                "vault-hint-foreign-name" => Some(hint_payload("global", "some_other_global_secret")),
                _ => None,
            };
            if let Some(hint) = hint {
                let _ = publish_ephemeral_lossy(&nc, &provider, "secret_vault.rotated", &hint).await;
            }
            // bounded wait on the measured effect itself — the vault re-read.
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(2500);
            loop {
                let reads = vault_state.lock().map(|g| g.reads).unwrap_or(0);
                if reads != reads_baseline || std::time::Instant::now() > deadline {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            let reads_after = vault_state.lock().map(|g| g.reads).unwrap_or(0) - reads_baseline;
            // settle past the refresh key derivation, then the probe frame.
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            let _ = publish_ephemeral_lossy(
                &nc,
                &provider,
                "probe.vault-hint",
                &Value::object([("probe".to_string(), Value::string("post-rotation"))]),
            )
            .await;
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            probes.insert("vault_reads_after_rotation", Value::Number(reads_after as f64));
        }
    }

    let outcome = OrderedObject::from_iter([
        ("scenario".to_string(), Value::string(scenario)),
        (
            "boot_error".to_string(),
            boot_error.map(Value::string).unwrap_or(Value::Null),
        ),
        (
            "onready_count".to_string(),
            Value::Number(onready_count_read.lock().map(|g| *g).unwrap_or(0) as f64),
        ),
        ("probes".to_string(), Value::Object(probes)),
    ]);
    println!("BOOT-OUTCOME:{}", ext_json_stringify(&Value::Object(outcome), None));
    use std::io::Write;
    let _ = std::io::stdout().flush();

    if scenario == "shutdown" {
        if let Some(ctx) = ctx {
            // drive the real GracefulShutdown path — the same method the
            // signal handler invokes (POSIX self-signal is not portable;
            // the cleanup orchestration is the measured contract).
            let shutdown = Arc::clone(&ctx.shutdown);
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                shutdown.shutdown(143).await;
            });
            tokio::time::sleep(std::time::Duration::from_millis(5000)).await;
            return;
        }
    }
    // non-shutdown scenarios self-exit — the driver harvests the outcome.
    std::process::exit(0);
}

fn hint_payload(scope: &str, name: &str) -> Value {
    Value::object([
        ("scope".to_string(), Value::string(scope)),
        ("name".to_string(), Value::string(name)),
        ("generation".to_string(), Value::bigint(2)),
        ("rotated_at".to_string(), Value::bigint(1767224645000i64)),
    ])
}
