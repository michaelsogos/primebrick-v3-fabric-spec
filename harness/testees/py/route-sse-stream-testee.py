"""route-sse-stream-testee (python) — thin stdin/stdout adapter over the REAL
python make_rpc_router streaming route on the REAL python http server. Same
scenario-execution semantics as the reference fixture: the handler executes
the action script; bigint values arrive as tagged descriptors and are
materialized here (input declares values, never implementation behavior).
Never masks, never judges."""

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

from primebrick_sdk.http_server import create_http_server  # noqa: E402
from primebrick_sdk.rpc_router import RpcRoute, make_rpc_router  # noqa: E402


def materialize(value):
    if isinstance(value, list):
        return [materialize(v) for v in value]
    if isinstance(value, dict):
        if value.get("k") == "bigint" and isinstance(value.get("v"), str):
            return int(value["v"])
        return {k: materialize(v) for k, v in value.items()}
    return value


def build_router(script):
    async def handler(ctx):
        for action in script:
            op = action["op"]
            if op == "set-header":
                ctx["res"].headers[action["name"]] = action["value"]
            elif op == "send":
                ev = action["event"]
                out = {}
                if ev.get("id") is not None:
                    out["id"] = ev["id"]
                if ev.get("event") is not None:
                    out["event"] = ev["event"]
                out["data"] = materialize(ev.get("data"))
                ctx["sse"].send(out)
            elif op == "comment":
                ctx["sse"].comment(action["text"])
            elif op == "close":
                ctx["sse"].close()
        return None

    return make_rpc_router(
        [RpcRoute("GET", "/api/v1/stream/events", handler, auth="public", streaming="sse")],
        {},
    )


def fire_probe(port, method, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(method, path)
        resp = conn.getresponse()
        body_text = resp.read().decode("utf-8")
        headers = {}
        for name in (
            "content-type",
            "cache-control",
            "connection",
            "x-accel-buffering",
            "x-content-type-options",
            "x-conversation-uuid",
        ):
            v = resp.getheader(name)
            if v is not None:
                headers[name] = v
        return {"kind": "returned", "status": resp.status, "headers": headers, "body_text": body_text}
    finally:
        conn.close()


async def execute(inp):
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_router(inp["script"]),
        internal_provenance="off",
    )
    try:
        p = inp["probe"]
        return await asyncio.to_thread(fire_probe, server.port, p["method"], p["path"])
    finally:
        await server.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "route-sse-stream-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "route-sse-stream-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


main()
