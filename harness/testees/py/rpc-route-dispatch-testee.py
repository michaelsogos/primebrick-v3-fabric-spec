"""rpc-route-dispatch-testee (python) — thin stdin/stdout adapter over the REAL
python rpc router mounted on the REAL python http server. Each probe scenario
boots the actual create_http_server on an OS-assigned loopback port, fires a
real HTTP request and captures status/content-type/location/parsed-body on the
wire — never masks, never judges. Construction cases measure fail-fast in-process.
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
for src, probe in ((_SDK_SRC, "primebrick_sdk/rpc_router.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.auth_verify import AuthError  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402
from primebrick_sdk.rpc_router import RbacDeniedError, RpcRoute, make_rpc_router  # noqa: E402


def build_router():
    async def probe_handler(ctx):
        return {"params": ctx["params"], "q": ctx["query"].get("q")}

    async def object_handler(ctx):
        return {"answer": 42, "nested": {"ok": True}, "list": ["a", "b"]}

    async def null_handler(ctx):
        return None

    async def redirect_handler(ctx):
        return {"_control": "redirect", "url": "/api/v1/envelope/object"}

    async def response_handler(ctx):
        return {"_control": "response", "status": 201, "body": {"made": True}}

    def issues_validator(raw):
        err = Exception("validation failed")
        err.issues = [
            {"path": ["name"], "code": "too_small", "message": "name is required"},
            {"path": ["address", "zip"], "code": "invalid_string", "message": "zip malformed"},
        ]
        raise err

    def plain_validator(raw):
        raise Exception("bad shape")

    async def never_reached(ctx):
        return {"never": "reached"}

    async def auth_crash(ctx):
        raise AuthError("AUTH_USER_CONTEXT_MISSING", "no identity context")

    async def rbac_crash(ctx):
        raise RbacDeniedError(["customer.read"])

    async def asset_handler(ctx):
        return {"file": ctx["params"].get("file")}

    return make_rpc_router(
        [
            RpcRoute("GET", "/api/v1/things/:uuid/probe", probe_handler, auth="public"),
            RpcRoute("GET", "/api/v1/assets/:file*", asset_handler, auth="public"),
            RpcRoute("GET", "/api/v1/envelope/object", object_handler, auth="public"),
            RpcRoute("GET", "/api/v1/envelope/null", null_handler, auth="public"),
            RpcRoute("GET", "/api/v1/control/redirect", redirect_handler, auth="public"),
            RpcRoute("GET", "/api/v1/control/response", response_handler, auth="public"),
            RpcRoute("POST", "/api/v1/validate/issues", never_reached, auth="public", traffic={"ip_only": True}, body=issues_validator),
            RpcRoute("POST", "/api/v1/validate/plain", never_reached, auth="public", traffic={"ip_only": True}, body=plain_validator),
            RpcRoute("GET", "/api/v1/crash/auth", auth_crash, auth="public"),
            RpcRoute("GET", "/api/v1/crash/rbac", rbac_crash, auth="public"),
        ]
    )


def fire_request(port, method, path, headers, body):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        resp = conn.getresponse()
        payload = resp.read()
        return resp.status, resp.getheader("content-type"), resp.getheader("location"), payload
    finally:
        conn.close()


async def execute_probe(input_data):
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_router(),
        internal_provenance="off",
    )
    try:
        p = input_data["probe"]
        status, content_type, location, payload = await asyncio.to_thread(
            fire_request, server.port, p["method"], p["path"], p.get("headers"), p.get("body")
        )
        text = payload.decode("utf-8")
        try:
            body = json.loads(text)
        except Exception:
            body = text
        return {"kind": "returned", "status": status, "content_type": content_type, "location": location, "body": body}
    finally:
        await server.close()


def construction(kind):
    try:
        if kind == "no-permissions":
            make_rpc_router([RpcRoute("GET", "/api/v1/secret", lambda ctx: None)])
        elif kind == "wildcard-not-last":
            make_rpc_router([RpcRoute("GET", "/api/v1/x/:rest*/:tail*", lambda ctx: None, auth="public")])
        else:
            make_rpc_router(
                [RpcRoute("GET", "/api/v1/public-mfa", lambda ctx: None, auth="public", mfa={"action": "x", "target_resource": "y"})]
            )
        return {"kind": "returned", "constructed": True}
    except Exception as err:
        return {"kind": "threw", "error_name": type(err).__name__, "message": str(err)}


def execute_scenario(input_data):
    if input_data["op_kind"] == "construction":
        return construction(input_data["construction"])
    return asyncio.run(execute_probe(input_data))


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "rpc-route-dispatch-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "rpc-route-dispatch-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
