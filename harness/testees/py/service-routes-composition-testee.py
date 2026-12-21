"""service-routes-composition-testee (python) — thin stdin/stdout adapter over
the REAL python make_service_routes composition mounted on the real HTTP server.
Never masks, never judges."""

import asyncio
from types import SimpleNamespace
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
for src, probe in ((_SDK_SRC, "primebrick_sdk/service_routes.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.auth_config import init_auth_config, load_auth_config  # noqa: E402
from primebrick_sdk.auth_user_serializer import serialize_auth_user_to_headers  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402
from primebrick_sdk.rpc_router import RpcRoute  # noqa: E402
from primebrick_sdk.service_routes import (  # noqa: E402
    EntityPermissions,
    EntityRouteDecl,
    EntitySpec,
    ServiceInfo,
    ServiceRoutesInput,
    ServiceTag,
    make_service_routes,
)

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
        "id": "u-admin-1", "idp_code": "loc", "email": "admin@example.com", "name": "Fixture Admin",
        "roles": ["admin"], "permissions": [], "is_admin": True, "is_system": False,
        "idp_org": "org-1", "idp_username": "fixture.admin",
    }


def echo_service():
    async def list_(query):
        return {"echo": "list", "query": query}
    async def get(uuid):
        return {"echo": "get", "uuid": uuid}
    async def create(entity):
        return {"echo": "create", "entity": entity}
    async def update(uuid, entity):
        return {"echo": "update", "uuid": uuid, "entity": entity}
    async def delete(uuid, version, reasons=None):
        return {"echo": "delete", "uuid": uuid, "version": version}
    return SimpleNamespace(
        list=list_, get=get, create=create, update=update, delete=delete, clonable=False, auditable=False,
    )


def review_route(input_data, copy=False):
    unknown = input_data.get("construction") == "unknown-entity"
    invalid = input_data.get("construction") == "invalid-chrome"

    async def handler(ctx):
        return {"reviewed": ctx["params"]["uuid"], "note": (ctx.get("body") or {}).get("note")}

    return RpcRoute(
        "POST",
        "/api/v1/actions/fixture-items/:uuid/review-copy" if copy else "/api/v1/actions/fixture-items/:uuid/review",
        handler,
        auth="user",
        permissions=["fixture_item.review"],
        body=lambda raw: raw,
        entity_op={
            "entity": "missing_entity" if unknown else "fixture_item",
            "op": "review",
            "cta": {"placement": "row", "icon": "exec-start", "color": "destructive" if invalid else "success", "variant": "outline"},
        },
        openapi={
            "summary": "Review a fixture item",
            "description": "Fixture custom operation used to measure entity_op composition.",
            "tags": ["fixture_items"],
            "requestSchema": {"type": "object"},
            "responseSchema": {"type": "object"},
        },
    )


def ping_route():
    async def handler(ctx):
        return {"pong": ctx["params"]["code"]}

    return RpcRoute(
        "GET", "/api/v1/actions/fixture-ping/:code", handler, auth="public",
        openapi={
            "summary": "Ping the fixture service",
            "description": "Public fixture RPC route used to measure OpenAPI derivation.",
            "tags": ["fixture"],
            "responseSchema": {"type": "object", "required": ["pong"], "properties": {"pong": {"type": "string"}}},
        },
    )


def fixture_meta(input_data):
    if input_data.get("authored_cta_override"):
        authored = [{"action_name": "review", "translation_key": "fixture.actions.review_override"}]
    elif input_data.get("construction") == "cta-without-route":
        authored = [{"action_name": "missing_op", "translation_key": "fixture.actions.missing"}]
    else:
        authored = []
    return {
        "uid": "uuid", "entities_ns": "fixture", "display_field": "name",
        "fields": [
            {"key": "uuid", "type": "uuid", "label_key": "fixture.fields.uuid"},
            {"key": "name", "type": "string", "label_key": "fixture.fields.name"},
        ],
        "columns": [{"key": "uuid", "order": 1}, {"key": "name", "order": 2}],
        "table": {"row_custom_actions": authored},
    }


def build_handler(input_data):
    rpc_routes = [review_route(input_data), review_route(input_data, True), ping_route()] if input_data.get("construction") == "duplicate-op" else [review_route(input_data), ping_route()]
    return make_service_routes(
        ServiceRoutesInput(
            info=ServiceInfo(title="Fixture Service", version="1.0.0", description="Service-routes composition fixture"),
            schemas=["fixture"],
            server_url="http://fixture-service.local",
            tags=[ServiceTag(name="fixture", description="Fixture operations")],
            entities=[
                EntityRouteDecl(
                    entity_name="fixture_item",
                    service=echo_service(),
                    permissions=EntityPermissions(
                        meta=["fixture_item.meta"], list=["fixture_item.list"], get=["fixture_item.get"],
                        create=["fixture_item.create"], update=["fixture_item.update"], delete=["fixture_item.delete"],
                        export=["fixture_item.export"],
                    ),
                    meta=fixture_meta(input_data),
                    spec=EntitySpec(tag="fixture_items", label="fixture item"),
                )
            ],
            rpc=[rpc_routes],
        )
    )


def fire_request(port, probe, headers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        body = json.dumps(probe["body"]) if "body" in probe else None
        conn.request(probe["method"], probe["path"], body=body, headers={"content-type": "application/json", **headers})
        resp = conn.getresponse()
        payload = resp.read().decode("utf-8")
        try:
            parsed = json.loads(payload)
        except Exception:
            parsed = payload
        return {"status": resp.status, "content_type": resp.getheader("content-type"), "body": parsed}
    finally:
        conn.close()


async def execute_probe(input_data):
    await ensure_auth_config()
    server = await create_http_server(
        port=0, service_name="fixture-service", service_version="0.0.0-fixture",
        service_url="http://fixture-service.local", route_handler=build_handler(input_data), internal_provenance="off",
    )
    try:
        headers = serialize_auth_user_to_headers(fixture_admin(), FIXTURE_AUTH_CONFIG)
        responses = []
        for probe in input_data.get("probes") or []:
            responses.append(await asyncio.to_thread(fire_request, server.port, probe, headers))
        return {"kind": "returned", "responses": responses}
    finally:
        await server.close()


def execute_scenario(input_data):
    if input_data.get("op_kind") == "construct":
        try:
            build_handler(input_data)
            return {"kind": "constructed"}
        except Exception as err:
            return {"kind": "construction-error", "error_name": type(err).__name__, "message": str(err)}
    return asyncio.run(execute_probe(input_data))


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "service-routes-composition-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "service-routes-composition-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
