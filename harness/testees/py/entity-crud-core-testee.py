"""entity-crud-core-testee (python) — thin stdin/stdout adapter over the REAL
python make_entity_router composed on the REAL python rpc router + http server.
Same scenario-execution semantics as the reference fixture: echo service,
gateway identity headers via the real serializer, admin RBAC bypass (already
measured semantics). Never masks, never judges."""

import asyncio
import http.client
from types import SimpleNamespace
import json
import sys
from pathlib import Path

for stream in (sys.stdout, sys.stdin, sys.stderr):
    if stream.encoding and stream.encoding.lower() != "utf-8":
        stream.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = _ROOT / "primebrick-v3-core-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk/entity_router.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.auth_config import init_auth_config, load_auth_config  # noqa: E402
from primebrick_sdk.auth_user_serializer import serialize_auth_user_to_headers  # noqa: E402
from primebrick_sdk.entity_router import make_entity_router  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402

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


def fixture_admin():
    return {
        "id": "u-admin-1",
        "idp_code": "loc",
        "email": "admin@example.com",
        "name": "Fixture Admin",
        "roles": ["admin"],
        "permissions": [],
        "is_admin": True,
        "is_system": False,
        "idp_org": "org-1",
        "idp_username": "fixture.admin",
    }


def make_echo_service(clonable=False, auditable=False):
    async def list_(query):
        return {"echo": "list", "query": query}

    async def get(uuid):
        return {"echo": "get", "uuid": uuid}

    async def create(entity):
        return {"echo": "create", "entity": entity}

    async def update(uuid, entity):
        return {"echo": "update", "uuid": uuid, "entity": entity}

    async def delete(uuid, version, reasons=None):
        return {"echo": "delete", "uuid": uuid, "version": version, "reasons": reasons}

    async def restore(uuid, version, reasons=None):
        return {"echo": "restore", "uuid": uuid, "version": version, "reasons": reasons}

    async def purge(uuid, version):
        return {"echo": "purge", "uuid": uuid, "version": version}

    return SimpleNamespace(
        list=list_,
        get=get,
        create=create,
        update=update,
        delete=delete,
        restore=restore,
        purge=purge,
        clonable=clonable,
        auditable=auditable,
    )


CRUD_PERMISSIONS = {
    "meta": ["fixture_entity.meta"],
    "list": ["fixture_entity.list"],
    "get": ["fixture_entity.get"],
    "create": ["fixture_entity.create"],
    "update": ["fixture_entity.update"],
    "delete": ["fixture_entity.delete"],
    "restore": ["fixture_entity.restore"],
    "purge": ["fixture_entity.purge"],
}


def build_handler(inp):
    svc = inp.get("service") or {}
    service = make_echo_service(clonable=svc.get("clonable") is True, auditable=svc.get("auditable") is True)
    permissions = dict(CRUD_PERMISSIONS)
    for key, value in (inp.get("permissions") or {}).items():
        permissions[key] = value
    config = {
        "entity_name": "fixture_entity",
        "service": service,
        "permissions": permissions,
    }
    if inp.get("meta"):
        config["meta"] = inp["meta"]
    return make_entity_router(config)


def fire_probe(port, probe, identity_headers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"content-type": "application/json"}
        headers.update(identity_headers)
        body = json.dumps(probe["body"]) if probe.get("body") is not None else None
        conn.request(probe["method"], probe["path"], body=body, headers=headers)
        resp = conn.getresponse()
        text = resp.read().decode("utf-8")
        try:
            parsed = json.loads(text)
        except Exception:
            parsed = text
        return {"status": resp.status, "body": parsed}
    finally:
        conn.close()


async def execute(inp):
    if inp.get("op_kind") == "construct":
        try:
            build_handler(inp)
            return {"kind": "constructed"}
        except Exception as err:
            return {"kind": "construction-error", "error_name": type(err).__name__, "message": str(err)}

    await ensure_auth_config()
    identity_headers = serialize_auth_user_to_headers(fixture_admin(), FIXTURE_AUTH_CONFIG)
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_handler(inp),
        internal_provenance="off",
    )
    try:
        responses = []
        for probe in inp.get("probes") or []:
            responses.append(await asyncio.to_thread(fire_probe, server.port, probe, identity_headers))
        return {"kind": "returned", "responses": responses}
    finally:
        await server.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "entity-crud-core-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "entity-crud-core-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


main()
