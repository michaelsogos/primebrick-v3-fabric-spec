"""route-mfa-stepup-testee (python) — thin stdin/stdout adapter over the REAL
python rpc router mfa chain on the REAL python http server. Identity headers
via the REAL python serializer; the consume port is fixture-injected with the
exact outcome kinds the TS fixture declares. Never masks, never judges."""

import asyncio
import http.client
import json
import sys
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

from primebrick_sdk.auth_config import init_auth_config, load_auth_config  # noqa: E402
from primebrick_sdk.auth_user_serializer import serialize_auth_user_to_headers  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402
from primebrick_sdk.rpc_router import RpcRoute, make_rpc_router  # noqa: E402

FIXTURE_AUTH_CONFIG = {"mode": "GATEWAY", "gateway": {"headers": {}}}

_auth_ready = False


class FixtureAuthPort:
    async def load(self):
        return FIXTURE_AUTH_CONFIG


async def ensure_auth_config():
    global _auth_ready
    if _auth_ready:
        return
    init_auth_config(FixtureAuthPort())
    await load_auth_config()
    _auth_ready = True


def fixture_user(identity):
    return {
        "id": "u-fixture-1",
        "idp_code": "loc",
        "email": "fixture@example.com",
        "name": "Fixture User",
        "roles": ["user"],
        "permissions": list(identity.get("permissions") or []),
        "is_admin": identity.get("isAdmin") is True,
        "is_system": identity.get("isSystem") is True,
        "idp_org": "org-1",
        "idp_username": "fixture.user",
    }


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
    }
    # presence-conditional, positionally exact — mirror of the reference
    # projection: deepEqual compares keys positionally
    if "org_uuid" in user:
        out["org_uuid"] = user["org_uuid"]
    if "team_uuids" in user:
        out["team_uuids"] = list(user["team_uuids"])
    out["idp_username"] = user.get("idp_username")
    if user.get("locale") is not None:
        out["locale"] = user["locale"]
    return out


def fixture_consume(outcome):
    kind = (outcome or {}).get("kind") or "ok-self"

    async def consume(token, action, target_resource):
        if kind == "ok-self":
            return {"ok": True, "user_uuid": "u-fixture-1"}
        if kind == "ok-other":
            return {"ok": True, "user_uuid": "u-someone-else"}
        if kind == "reject":
            return {"ok": False, "code": (outcome or {}).get("code") or "MFA_TOKEN_EXPIRED"}
        raise RuntimeError("connection refused")

    return consume


def build_router(outcome):
    async def echo(ctx):
        return {"user": project_user(ctx["user"])}

    return make_rpc_router(
        [
            RpcRoute("DELETE", "/api/v1/ai/foo/:uuid", echo, auth="user", permissions=["ai.foo.delete.single"], mfa={"action": "delete", "target_resource": "ai_foo"}),
            RpcRoute("PUT", "/api/v1/ai/bar/:uuid", echo, auth="user", permissions=["ai.bar.update.single"], mfa={"action": "update", "target_resource": "ai_bar"}),
        ],
        {"mfa_consume": fixture_consume(outcome)},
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
    await ensure_auth_config()
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_router(input_data.get("consume_outcome")),
        internal_provenance="off",
    )
    try:
        headers = {}
        identity = input_data.get("identity") or {}
        if identity.get("present"):
            headers.update(serialize_auth_user_to_headers(fixture_user(identity), FIXTURE_AUTH_CONFIG))
        if input_data.get("token") is not None:
            headers["x-mfa-action-authorization"] = input_data["token"]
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
            if req.get("op") != "route-mfa-stepup-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_probe(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "route-mfa-stepup-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
