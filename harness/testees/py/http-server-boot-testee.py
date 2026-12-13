"""http-server-boot-testee (python) — thin stdin/stdout adapter over the REAL
python http server. Each scenario boots the actual create_http_server on an
OS-assigned loopback port, fires a real HTTP request and captures
status/content-type/parsed-body on the wire — never masks, never judges.
"""

import asyncio
import http.client
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr.encoding and sys.stderr.encoding.lower() != "utf-8":
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = _ROOT / "primebrick-v3-core-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk/http_server.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.auth_verify import AuthError  # noqa: E402
from primebrick_sdk.http_server import HealthCheck, create_http_server  # noqa: E402

FIXTURE_SERVICE_URL = "http://fixture-service.local"
FIXTURE_SERVICE_NAME = "fixture-service"
FIXTURE_SERVICE_VERSION = "0.0.0-fixture"


class Error(Exception):
    """The fixture's generic crash — the scenario measures the error-name
    mapping, and the generic error in the reference model is named Error."""


class DbPingOk:
    async def ping(self):
        return True


def build_health_check(variant):
    if variant == "none":
        return None
    if variant == "ok":
        async def nats_ok():
            return {"ok": True}

        return HealthCheck(DbPingOk(), {"nats": nats_ok})

    async def nats_failing():
        raise RuntimeError("NATS connection is not alive")

    return HealthCheck(DbPingOk(), {"nats": nats_failing})


def build_route_handler(variant):
    if variant == "none":
        return None
    if variant == "echo":
        async def echo(req, res):
            res.write_head(200, {"content-type": "application/json"})
            res.end(json.dumps({"reached": "echo-handler"}))
            return True

        return echo
    if variant == "crash":
        async def crash(req, res):
            raise Error("fixture handler crash")

        return crash
    if variant == "auth-crash":
        async def auth_crash(req, res):
            err = AuthError("RBAC_PERMISSION_DENIED", "fixture forbidden action")
            err.status = 403
            raise err

        return auth_crash
    raise RuntimeError(f"unknown route handler variant {variant}")


def fire_request(port, method, path, headers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        body_bytes = resp.read()
        content_type = resp.getheader("content-type")
        return resp.status, content_type, body_bytes
    finally:
        conn.close()


async def execute_scenario(input_data):
    server_cfg = input_data["server"]
    server = await create_http_server(
        port=0,
        service_name=FIXTURE_SERVICE_NAME,
        service_version=FIXTURE_SERVICE_VERSION,
        service_url=FIXTURE_SERVICE_URL,
        health_check=build_health_check(server_cfg.get("health", "none")),
        route_handler=build_route_handler(server_cfg.get("route_handler", "none")),
        identity_exempt_paths=list(server_cfg.get("exempt_paths") or []),
        internal_provenance=server_cfg.get("provenance", "off"),
    )
    try:
        req = input_data["request"]
        status, content_type, body_bytes = await asyncio.to_thread(
            fire_request, server.port, req["method"], req["path"], req.get("headers")
        )
        text = body_bytes.decode("utf-8")
        try:
            body = json.loads(text)
        except Exception:
            body = text
        return {"kind": "returned", "status": status, "content_type": content_type, "body": body}
    finally:
        await server.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "http-server-boot-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_scenario(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "http-server-boot-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
