/** boot-orchestration boot-entry — subprocess fixture service.
 *
 * Runs the REAL createMicroservice with scripted consumer ports and probes
 * the live HTTP surface, then prints one `BOOT-OUTCOME:<json>` line.
 * The package.json in this directory makes argv[1]-walked identity resolve
 * to `primebrick-bootfixture` → service_code `bootfixture`.
 * No src/ directory here by design: docsPackStale() returns false, so the
 * docs-emit branch never fires in fixture scope.
 */
import { createMicroservice } from "../../../../primebrick-v3-sdk/dist/microservice/create-microservice.js";
import { makeRpcRouter } from "../../../../primebrick-v3-sdk/dist/http/rpc-router.js";
import { appendFileSync } from "node:fs";

const SCENARIO = process.env.BOOT_SCENARIO ?? "boot-happy";
const PORT = parseInt(process.env.BOOT_HTTP_PORT ?? "39881", 10);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const NATS_URL = process.env.BOOT_NATS_URL ?? "nats://127.0.0.1:4229";
const FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface";

// closed-set env preflight runs inside createMicroservice — DATABASE_URL is
// required, never connected (the DAL pool is scripted in this fixture).
process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:5432/fixture";
delete process.env.DATABASE_SCHEMA;

const trace: string[] = [];
const TRACE_FILE = `trace-${process.env.BOOT_HTTP_PORT ?? "unknown"}.jsonl`;
function mark(m: string) {
  trace.push(m);
  try {
    appendFileSync(TRACE_FILE, JSON.stringify(m) + "\n");
  } catch {
    /* best-effort trace */
  }
}
let migrationRunCount = 0;
let migrationHealthy = SCENARIO !== "degraded" && SCENARIO !== "remediation";
let onreadyCount = 0;

function pingRoute(): any {
  return {
    method: "GET",
    path: "/api/v1/actions/fixture-ping/:code",
    auth: "public",
    openapi: {
      summary: "Ping the fixture service",
      description: "Public fixture RPC route — the domain-traffic probe.",
      tags: ["fixture"],
      responseSchema: { type: "object", properties: { pong: { type: "string" } } },
    },
    handler: async (ctx: any) => ({ pong: ctx.params.code }),
  };
}

function scriptedVaultPool() {
  return {
    async query(text: string, _params?: unknown[]) {
      if (text.includes("secret_vault_generations")) {
        if (SCENARIO === "no-vault") return { rows: [], rowCount: 0 };
        return {
          rows: [{ generation: "1", material: FIXTURE_PART_B }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        query: async () => ({ rows: [], rowCount: 0 }),
        release: () => {},
      };
    },
  };
}

function migrationResult(degraded: boolean) {
  return {
    mode: "auto",
    degraded,
    applied: degraded ? [] : ["0001_fixture"],
    failed: degraded ? [{ patch_name: "0002_broken", error: "fixture-critical-failure" }] : [],
    pendingReview: [],
    skipped: [],
    securityEvents: [],
  };
}

function scriptedMigrationEngine() {
  return {
    async runMigrations(_opts: unknown) {
      migrationRunCount += 1;
      mark(`migration:run#${migrationRunCount}`);
      // remediation scenario: fail the boot run, heal at the first recovery rerun
      if (SCENARIO === "remediation" && migrationRunCount >= 2) migrationHealthy = true;
      return migrationResult(!migrationHealthy);
    },
    async retryFailedPatches(_pool: unknown, _schema: string, _actor?: string) {
      mark("migration:retry-failed");
      if (SCENARIO === "remediation") migrationHealthy = true;
      return 1;
    },
    async registryStatus() {
      return [];
    },
    async approvePendingReview() {
      return false;
    },
    async resolveManually() {
      return false;
    },
    async checkDrift() {
      return { clean: true };
    },
    isDriftClean: () => true,
  };
}

async function probe(path: string): Promise<{ status: number; content_type: string | null; body: unknown }> {
  try {
    const res = await fetch(`${BASE_URL}${path}`);
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* raw text */
    }
    return { status: res.status, content_type: res.headers.get("content-type"), body };
  } catch (error) {
    return { status: 0, content_type: null, body: `probe-error: ${(error as Error).message}` };
  }
}

async function main() {
  const branded = makeRpcRouter([pingRoute()]) as any;
  // entity declarations riding the factory brand — same duck-typed channel
  // makeServiceRoutes attaches in production; feeds entity/event auto-declare.
  branded.entityDecls = [{ entityName: "fixture_item", meta: null }];

  const useDbPatches = SCENARIO === "degraded" || SCENARIO === "remediation";
  const routeHandler = SCENARIO === "unbranded" ? (async () => false) as any : branded;

  let bootError: string | null = null;
  let ctx: any = null;
  try {
    ctx = await createMicroservice({
      serviceName: "bootfixture",
      serviceDisplayName: "Boot Fixture",
      serviceDescription: "boot-orchestration conformance fixture",
      icon: "exec-start",
      iconType: "icon",
      schemas: ["bootfixture"],
      partOf: "system",
      envSchema: {
        DATABASE_URL: { required: true, description: "fixture" },
      },
      initDal: () => {
        mark("dal:init");
      },
      dalClose: async () => {
        mark("dal:close");
      },
      dalPool: () => scriptedVaultPool() as any,
      configRepositoryAdapter: () => ({
        findAll: async () => {
          mark("config:findAll");
          return [
            { key: "nats_url", value: NATS_URL },
            { key: "service_base_url", value: BASE_URL },
            { key: "be_base_url", value: "http://127.0.0.1:39999" },
            { key: "http_port", value: String(PORT) },
          ];
        },
      }),
      authConfigPort: () => ({
        load: async () => {
          mark("auth:load");
          return {
            mode: "strict",
            roles_path: "roles",
            oidc: { issuer: "http://fixture-idp", audience: "fixture" },
            gateway: { public_keys: [], headers: {} },
            enable_email_verification_check: false,
          } as any;
        },
      }),
      healthCheckPort: () => ({
        ping: async () => true,
      }),
      routeHandler,
      internalProvenance: "off",
      endpoints: { ping: "/api/v1/actions/fixture-ping/abc" },
      ...(useDbPatches
        ? {
            dbPatches: {
              engine: scriptedMigrationEngine(),
              pool: () => scriptedVaultPool(),
              patchesDir: "db-meta/patches",
            },
          }
        : {}),
      onReady: async () => {
        onreadyCount += 1;
        mark(`onready#${onreadyCount}`);
      },
    });
  } catch (error) {
    bootError = (error as Error).message;
  }

  const probes: Record<string, unknown> = {};
  if (!bootError) {
    probes.health = await probe("/health");
    if (SCENARIO !== "remediation") probes.ping_initial = await probe("/api/v1/actions/fixture-ping/abc");
    if (SCENARIO === "remediation") {
      // first heartbeat is immediate-first — the auto-recovery tick flips the
      // gate without any 30s wait. Poll briefly for the reopened gate.
      const deadline = Date.now() + 8000;
      let finalProbe: unknown = null;
      while (Date.now() < deadline) {
        const p = await probe("/api/v1/actions/fixture-ping/abc");
        finalProbe = p;
        if (p.status !== 503) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      probes.ping_after_recovery = finalProbe;
    }
  }

  const outcome = {
    scenario: SCENARIO,
    boot_error: bootError,
    trace,
    onready_count: onreadyCount,
    probes,
  };
  process.stdout.write(`BOOT-OUTCOME:${JSON.stringify(outcome)}\n`);

  if (SCENARIO === "shutdown" && !bootError) {
    // drive the real GracefulShutdown path — the same method the signal handler
    // invokes (POSIX self-signal is not deliverable on Windows; signal wiring
    // is thin OS glue, the cleanup orchestration is the measured contract).
    void ctx.shutdown.shutdown("SIGTERM", 143);
    await new Promise((r) => setTimeout(r, 5000));
    return;
  }
  process.exit(0);
}

void main();
