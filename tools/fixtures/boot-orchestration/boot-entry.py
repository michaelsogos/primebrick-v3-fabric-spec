"""boot-orchestration boot-entry (python) — subprocess fixture service.

Runs the REAL python create_microservice with scripted consumer ports and
probes the live HTTP surface, then prints one BOOT-OUTCOME:<json> line.
Mirrors the TS boot-entry exactly: same scenarios, same scripted semantics,
same trace markers — the conformance judgement belongs to the golden.
"""

import asyncio
import json
import os
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[4]
for src, probe in (
    (_ROOT / "primebrick-v3-sdk-py" / "src", "primebrick_sdk/create_microservice.py"),
    (_ROOT / "primebrick-v3-core-py" / "src", "primebrick_core/ext_json.py"),
):
    if not (src / probe).exists():
        print(f"boot-entry fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.create_microservice import create_microservice  # noqa: E402
from primebrick_sdk.rpc_router import RpcRoute, make_rpc_router  # noqa: E402

SCENARIO = os.environ.get("BOOT_SCENARIO", "boot-happy")
PORT = int(os.environ.get("BOOT_HTTP_PORT", "39881"))
BASE_URL = f"http://127.0.0.1:{PORT}"
NATS_URL = os.environ.get("BOOT_NATS_URL", "nats://127.0.0.1:4229")
FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface"

os.environ["DATABASE_URL"] = "postgres://fixture:fixture@127.0.0.1:5432/fixture"
os.environ.pop("DATABASE_SCHEMA", None)

TRACE_FILE = f"trace-{os.environ.get('BOOT_HTTP_PORT', 'unknown')}.jsonl"
trace: list[str] = []


def mark(m: str) -> None:
    trace.append(m)
    try:
        with open(TRACE_FILE, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(m) + "\n")
    except Exception:
        pass


migration_state = {"run_count": 0, "healthy": SCENARIO not in ("degraded", "remediation")}
onready = {"count": 0}


def ping_route():
    async def handler(ctx):
        return {"pong": ctx["params"]["code"]}

    return RpcRoute(
        "GET",
        "/api/v1/actions/fixture-ping/:code",
        handler,
        auth="public",
        openapi={
            "summary": "Ping the fixture service",
            "description": "Public fixture RPC route — the domain-traffic probe.",
            "tags": ["fixture"],
            "responseSchema": {"type": "object", "properties": {"pong": {"type": "string"}}},
        },
    )


class ScriptedVaultPool:
    async def query(self, text, params=None):
        if "secret_vault_generations" in text:
            if SCENARIO == "no-vault":
                return []
            return [{"generation": "1", "material": FIXTURE_PART_B}]
        return []


def migration_result(degraded: bool) -> dict:
    return {
        "mode": "auto",
        "degraded": degraded,
        "applied": [] if degraded else ["0001_fixture"],
        "failed": [{"patch_name": "0002_broken", "error": "fixture-critical-failure"}] if degraded else [],
        "pendingReview": [],
        "skipped": [],
        "securityEvents": [],
    }


class ScriptedMigrationEngine:
    async def run_migrations(self, _opts):
        migration_state["run_count"] += 1
        mark(f"migration:run#{migration_state['run_count']}")
        if SCENARIO == "remediation" and migration_state["run_count"] >= 2:
            migration_state["healthy"] = True
        return migration_result(not migration_state["healthy"])

    async def retry_failed_patches(self, _pool, _schema, _actor=None):
        mark("migration:retry-failed")
        if SCENARIO == "remediation":
            migration_state["healthy"] = True
        return 1

    async def registry_status(self, *a):
        return []


async def probe(path: str) -> dict:
    loop = asyncio.get_running_loop()
    # urllib is blocking sync I/O — run it off-loop or the fixture freezes
    # the very server it is probing.
    return await loop.run_in_executor(None, _probe_sync, path)


def _probe_sync(path: str) -> dict:
    import urllib.request

    try:
        req = urllib.request.Request(f"{BASE_URL}{path}")
        with urllib.request.urlopen(req, timeout=5) as res:
            raw = res.read().decode("utf-8")
            try:
                body = json.loads(raw)
            except Exception:
                body = raw
            return {"status": res.status, "content_type": res.headers.get("content-type"), "body": body}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        try:
            body = json.loads(raw)
        except Exception:
            body = raw
        return {"status": err.code, "content_type": err.headers.get("content-type") if err.headers else None, "body": body}
    except Exception as err:
        return {"status": 0, "content_type": None, "body": f"probe-error: {err}"}


async def main() -> None:
    branded = make_rpc_router([ping_route()])
    branded.entity_decls = [{"entity_name": "fixture_item", "meta": None}]

    use_db_patches = SCENARIO in ("degraded", "remediation")
    route_handler = (lambda req, res: _false(req, res)) if SCENARIO == "unbranded" else branded

    boot_error = None
    ctx = None
    try:
        ctx = await create_microservice(
            service_name="bootfixture",
            service_display_name="Boot Fixture",
            service_description="boot-orchestration conformance fixture",
            icon="exec-start",
            icon_type="icon",
            schemas=["bootfixture"],
            part_of="system",
            env_schema={"DATABASE_URL": {"required": True, "description": "fixture"}},
            init_dal=lambda: mark("dal:init"),
            dal_close=_dal_close,
            dal_pool=lambda: ScriptedVaultPool(),
            config_repository_adapter=_config_repo,
            auth_config_port=_auth_port,
            health_check_port=_health_port,
            route_handler=route_handler,
            internal_provenance="off",
            endpoints={"ping": "/api/v1/actions/fixture-ping/abc"},
            db_patches={"engine": ScriptedMigrationEngine(), "pool": lambda: ScriptedVaultPool(), "patches_dir": "db-meta/patches"} if use_db_patches else None,
            on_ready=_on_ready,
        )
    except Exception as err:
        boot_error = str(err)

    probes: dict = {}
    if not boot_error:
        probes["health"] = await probe("/health")
        if SCENARIO != "remediation":
            probes["ping_initial"] = await probe("/api/v1/actions/fixture-ping/abc")
        if SCENARIO == "remediation":
            deadline = asyncio.get_running_loop().time() + 8
            final = None
            while asyncio.get_running_loop().time() < deadline:
                final = await probe("/api/v1/actions/fixture-ping/abc")
                if final["status"] != 503:
                    break
                await asyncio.sleep(0.2)
            probes["ping_after_recovery"] = final

    outcome = {
        "scenario": SCENARIO,
        "boot_error": boot_error,
        "trace": trace,
        "onready_count": onready["count"],
        "probes": probes,
    }
    sys.stdout.write(f"BOOT-OUTCOME:{json.dumps(outcome)}\n")
    sys.stdout.flush()

    if os.environ.get("BOOT_STAY_ALIVE") == "1" and not boot_error:
        # long-running service mode — the end-user proof boots a real living
        # microservice and probes it from the outside while it stays up.
        sys.stdout.write("BOOT-ALIVE\n")
        sys.stdout.flush()
        while True:
            await asyncio.sleep(1)
    if SCENARIO == "shutdown" and not boot_error:
        asyncio.ensure_future(ctx["shutdown"].shutdown("SIGTERM", 143))
        await asyncio.sleep(5)
        return
    os._exit(0)


async def _false(req, res):
    return False


async def _dal_close():
    mark("dal:close")


def _config_repo():
    class Repo:
        async def find_all(self):
            mark("config:findAll")
            return [
                {"key": "nats_url", "value": NATS_URL},
                {"key": "service_base_url", "value": BASE_URL},
                {"key": "be_base_url", "value": "http://127.0.0.1:39999"},
                {"key": "http_port", "value": str(PORT)},
            ]

    return Repo()


def _auth_port():
    class Port:
        async def load(self):
            mark("auth:load")
            return {
                "mode": "strict",
                "roles_path": "roles",
                "oidc": {"issuer": "http://fixture-idp", "audience": "fixture"},
                "gateway": {"public_keys": [], "headers": {}},
                "enable_email_verification_check": False,
            }

    return Port()


def _health_port():
    class Port:
        async def ping(self):
            return True

    return Port()


async def _on_ready():
    onready["count"] += 1
    mark(f"onready#{onready['count']}")


if __name__ == "__main__":
    asyncio.run(main())
