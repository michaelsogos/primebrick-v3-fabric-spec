"""route-traffic-enforcement-testee (python) — thin stdin/stdout adapter over
the REAL python rpc router traffic chain on the REAL python http server. Same
scenario-execution semantics as the reference fixture: verdict behavior and
extractors are declared by the input as data and materialized here; multi-probe
cases observe the success reward end-to-end. Never masks, never judges."""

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
from primebrick_sdk.shared_config import set_shared_config  # noqa: E402

VALID_CONFIG_DEFAULTS = {
    "security_rate_limit_auth_public_user_points": 5,
    "security_rate_limit_auth_public_user_duration_sec": 60,
    "security_rate_limit_auth_public_user_block_sec": 60,
    "security_rate_limit_auth_public_ip_points": 20,
    "security_rate_limit_auth_public_ip_duration_sec": 60,
    "security_rate_limit_ip_escalation_steps_sec": [60],
    "security_rate_limit_ip_escalation_reset_sec": 3600,
    "security_rate_limit_behind_reverse_proxy": False,
    "security_rate_limit_trusted_proxies": "127.0.0.1",
}

RESPONSE_HEADERS = ("retry-after", "content-type")


def make_extractor(decl):
    if not decl:
        return None
    if decl.get("kind") == "throw":
        def throwing(_input):
            raise RuntimeError("extractor boom")
        return throwing
    if decl.get("kind") == "body-field":
        field = decl["field"]

        def body_field(inp):
            body = inp.get("body")
            if isinstance(body, dict) and isinstance(body.get(field), str):
                return body[field]
            return None

        return body_field
    raise RuntimeError(f"unknown extractor kind {decl.get('kind')}")


def make_fixture_port(spec):
    rewarded: set = set()
    consumed: set = set()

    class FixturePort:
        async def consume(self, inp):
            mode = spec.get("mode")
            if mode == "throw":
                raise RuntimeError("redis connection refused")
            if mode == "allow":
                return {"allowed": True}
            if mode == "deny":
                return {"allowed": False, "retry_after_sec": spec.get("retry_after_sec", 42)}
            if mode == "reward-automaton":
                key = inp.get("user_key")
                if key is not None and key in consumed and key not in rewarded:
                    return {"allowed": False, "retry_after_sec": 42}
                if key is not None:
                    consumed.add(key)
                return {"allowed": True}
            d = spec.get("deny_if") or {}
            hit = False
            if d.get("user_key_equals") is not None:
                hit = inp.get("user_key") == d["user_key_equals"]
            if d.get("user_key_null") is True:
                hit = inp.get("user_key") is None
            if d.get("ip_key_equals") is not None:
                hit = inp.get("ip_key") == d["ip_key_equals"]
            if d.get("ip_key_has_colon") is True:
                hit = ":" in (inp.get("ip_key") or "")
            if hit:
                return {"allowed": False, "retry_after_sec": spec.get("retry_after_sec", 42)}
            return {"allowed": True}

        async def reward(self, inp):
            if inp.get("user_key"):
                rewarded.add(inp["user_key"])

    return FixturePort()


def build_router(inp):
    r = inp.get("route") or {}
    traffic = {}
    if r.get("traffic_class"):
        traffic["class"] = r["traffic_class"]
    extractor = make_extractor(r.get("user_key_extractor"))
    if extractor:
        traffic["user_key"] = extractor
    if r.get("ip_only") is True:
        traffic["ip_only"] = True
    if r.get("success_reward") is False:
        traffic["success_reward"] = False
    if r.get("exempt_reason"):
        traffic["exempt_reason"] = r["exempt_reason"]

    echo = bool(r.get("echo_body"))

    async def handler(ctx):
        if echo:
            return {"echoed": ctx["body"]}
        return {"ok": True}

    kwargs = {
        "auth": r.get("auth", "public"),
        "body_format": r.get("body_format"),
    }
    if echo:
        kwargs["body"] = lambda raw: raw
    route = RpcRoute(r.get("method", "POST"), "/api/v1/login", handler, **kwargs)
    if traffic:
        route.traffic = traffic
    return make_rpc_router([route], {"traffic_port": make_fixture_port(inp.get("port") or {"mode": "allow"})})


def fire_probe(port, probe):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(probe["method"], probe["path"], body=probe.get("body"), headers=probe.get("headers") or {})
        resp = conn.getresponse()
        payload = resp.read()
        text = payload.decode("utf-8")
        try:
            body = json.loads(text)
        except Exception:
            body = text
        headers = {}
        for name in RESPONSE_HEADERS:
            v = resp.getheader(name)
            if v is not None:
                headers[name] = v
        return {"status": resp.status, "headers": headers, "body": body}
    finally:
        conn.close()


async def execute(inp):
    config = dict(VALID_CONFIG_DEFAULTS)
    overrides = inp.get("config") or {}
    if overrides.get("behind_reverse_proxy") is not None:
        config["security_rate_limit_behind_reverse_proxy"] = overrides["behind_reverse_proxy"]
    if overrides.get("trusted_proxies") is not None:
        config["security_rate_limit_trusted_proxies"] = overrides["trusted_proxies"]
    set_shared_config(config)

    if inp.get("op_kind") == "construct":
        try:
            build_router(inp)
            return {"kind": "constructed"}
        except Exception as err:
            return {"kind": "construction-error", "error_name": type(err).__name__, "message": str(err)}

    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_router(inp),
        internal_provenance="off",
    )
    try:
        responses = []
        for probe in inp.get("probes") or []:
            responses.append(await asyncio.to_thread(fire_probe, server.port, probe))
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
            if req.get("op") != "route-traffic-enforcement-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "route-traffic-enforcement-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


main()
