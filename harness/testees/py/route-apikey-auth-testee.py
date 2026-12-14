"""route-apikey-auth-testee (python) — thin stdin/stdout adapter over the REAL
python rpc router api_key chain on the REAL python http server. The key table
mirrors the TS fixture verbatim (FIXTURE-FAKE plaintexts), the port is
fixture-injected through the real ApiKeyPort shape. Never masks, never judges."""

import asyncio
import http.client
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

for stream in (sys.stdout, sys.stdin, sys.stderr):
    if stream.encoding and stream.encoding.lower() != "utf-8":
        stream.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = _ROOT / "primebrick-v3-core-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk/rpc_router.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.api_key import hash_api_key  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402
from primebrick_sdk.rpc_router import RpcRoute, make_rpc_router  # noqa: E402

KEY_TABLE = {
    "pbk_fixture_valid": {"name": "fixture-valid", "permissions": ["customer.read"], "is_system": False, "is_active": True, "expires_at": None},
    "pbk_fixture_inactive": {"name": "fixture-inactive", "permissions": ["customer.read"], "is_system": False, "is_active": False, "expires_at": None},
    "pbk_fixture_expired": {"name": "fixture-expired", "permissions": ["customer.read"], "is_system": False, "is_active": True, "expires_at": datetime(2020, 1, 1, tzinfo=timezone.utc)},
    "pbk_fixture_system": {"name": "fixture-system", "permissions": [], "is_system": True, "is_active": True, "expires_at": None},
    "pbk_fixture_noperm": {"name": "fixture-noperm", "permissions": [], "is_system": False, "is_active": True, "expires_at": None},
}


def fixture_api_key_port():
    by_hash = {}
    for plaintext, rec in KEY_TABLE.items():
        by_hash[hash_api_key(plaintext)] = {"uuid": f"uuid-{rec['name']}", **rec}

    class Port:
        async def find_by_hash(self, hash):
            return by_hash.get(hash)

    return Port()


def project_user(user):
    out = {
        "id": user["id"],
        "idp_code": user["idp_code"],
        "email": user.get("email"),
        "name": user.get("name"),
        "roles": list(user.get("roles") or []),
        "permissions": list(user.get("permissions") or []),
        "isAdmin": bool(user.get("is_admin")),
        "isSystem": bool(user.get("is_system")),
        "idp_org": user.get("idp_org"),
        "idp_username": user.get("idp_username"),
    }
    if user.get("locale") is not None:
        out["locale"] = user["locale"]
    return out


def build_router(port_mode):
    async def echo(ctx):
        return {"user": project_user(ctx["user"])}

    port = fixture_api_key_port()
    return make_rpc_router(
        [RpcRoute("GET", "/api/v1/s2s/data", echo, auth="api_key", permissions=["customer.read"])],
        {"api_key_port": (lambda: None) if port_mode == "null" else port},
    )


def fire_request(port, method, path, headers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        payload = resp.read()
        return resp.status, resp.getheader("content-type"), payload
    finally:
        conn.close()


async def execute_probe(input_data):
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_router(input_data.get("port_mode") or "normal"),
        internal_provenance="off",
    )
    try:
        headers = {}
        if input_data.get("authorization") is not None:
            headers["authorization"] = input_data["authorization"]
        p = input_data["probe"]
        status, content_type, payload = await asyncio.to_thread(fire_request, server.port, p["method"], p["path"], headers)
        text = payload.decode("utf-8")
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
            if req.get("op") != "route-apikey-auth-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_probe(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "route-apikey-auth-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
