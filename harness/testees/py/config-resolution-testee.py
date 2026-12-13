"""config-resolution-testee (python) — thin stdin/stdout adapter over the REAL
python config units against the dedicated fixture broker. The testee plays the
same BE-role as the reference fixture where needed: a raw queue subscriber on
config.get answering with the sealed fixture SharedConfig. It reports raw
outcomes — never masks, never judges.
"""

import asyncio
import json
import os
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
for src, probe in ((_SDK_SRC, "primebrick_sdk/config_loader.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

import nats  # noqa: E402

from primebrick_sdk.config_loader import ConfigLoader  # noqa: E402
from primebrick_sdk.nats_events import MessageKeyProvider  # noqa: E402
from primebrick_sdk.service_registrar import decode_inbound_message, encode_outbound_message  # noqa: E402
from primebrick_sdk.shared_config import (  # noqa: E402
    CONFIG_CHANGED_SUBJECT,
    SHARED_CONFIG_SUBJECT,
    fetch_shared_config,
    subscribe_config_changed,
)

CONFIG_NATS_URL = os.environ.get("LIFECYCLE_NATS_URL", "nats://127.0.0.1:4229")
FIXTURE_PART_B = "FIXTURE-FAKE-parteB-config-resolution-surface"

FIXTURE_SHARED_CONFIG = {
    "redis_url": "redis://127.0.0.1:6399",
    "telemetry": {
        "enabled": True,
        "otlp_endpoint": "http://127.0.0.1:4318",
        "sampler": "traceidratio",
        "sampler_arg": 0.25,
        "log_format": "json",
        "log_level": "debug",
    },
    "security_rate_limit_auth_public_user_points": 100,
    "security_rate_limit_auth_public_user_duration_sec": 300,
    "security_rate_limit_ip_escalation_steps_sec": [60, 300, 900],
    "security_rate_limit_behind_reverse_proxy": True,
    "security_rate_limit_trusted_proxies": "127.0.0.1,10.0.0.0/8",
}


def describe_value(value):
    """Wire-truth projection: integers crossing ext-json revive as bigint in
    the reference model — tagged descriptor exactly like the TS fixture."""
    if isinstance(value, bool) or value is None or isinstance(value, (str, float)):
        return value
    if isinstance(value, int):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, list):
        return [describe_value(v) for v in value]
    if isinstance(value, dict):
        return {k: describe_value(v) for k, v in value.items()}
    return str(value)


class MemoryPort:
    def __init__(self, rows):
        self.rows = list(rows or [])

    async def find_all(self):
        return self.rows


async def execute_loader(input_data):
    op = input_data["op_kind"]
    if op == "loader_preload_error":
        loader = ConfigLoader(MemoryPort([]))
        error = None
        try:
            loader.get("any_key")
        except Exception as exc:
            error = str(exc)
        return {"kind": "returned", "error": error}

    mem = MemoryPort(input_data.get("rows"))
    loader = ConfigLoader(mem)
    await loader.load()

    if op == "loader_get":
        return {
            "kind": "returned",
            "get_present": loader.get("nats_url"),
            "get_null_valued": loader.get("nullable_key"),
            "get_absent": loader.get("absent_key"),
            "get_all": loader.get_all(),
        }

    if op == "loader_require":
        def capture(key):
            try:
                loader.require(key)
                return None
            except Exception as exc:
                return str(exc)

        return {
            "kind": "returned",
            "require_missing_error": capture("absent_key"),
            "require_null_error": capture("null_key"),
            "require_empty_error": capture("empty_key"),
            "require_present_value": loader.require("present_key"),
        }

    if op == "loader_typed":
        def to_int(v):
            return int(v, 10) if isinstance(v, str) else int(v)

        missing_error = None
        try:
            loader.require_typed("absent_key", to_int)
        except Exception as exc:
            missing_error = str(exc)
        return {
            "kind": "returned",
            "get_typed_present": loader.get_typed("http_port", to_int),
            "get_typed_missing": loader.get_typed("absent_key", to_int),
            "require_typed_present": loader.require_typed("http_port", to_int),
            "require_typed_missing_error": missing_error,
        }

    if op == "loader_invalidate":
        stale = loader.get("mutable_key")
        mem.rows = list(input_data.get("rows_after") or [])
        loader.invalidate()
        error_after = None
        try:
            loader.get("mutable_key")
        except Exception as exc:
            error_after = str(exc)
        await loader.load()
        return {
            "kind": "returned",
            "stale_before_invalidate": stale,
            "error_after_invalidate": error_after,
            "fresh_after_reload": loader.get("mutable_key"),
        }

    raise RuntimeError(f"unknown loader op {op}")


async def wire_nats():
    async def fixture_reader():
        return {"generation": 1, "generations": {"1": FIXTURE_PART_B}}

    provider = MessageKeyProvider(fixture_reader)
    await provider.refresh()
    nc = await nats.connect(CONFIG_NATS_URL)
    return nc, provider


async def execute_fetch_shared(input_data):
    nc, provider = await wire_nats()
    subs = []
    buffer = []
    try:
        mode = input_data.get("responder_mode")

        if mode == "real":
            async def capture(msg):
                try:
                    decoded = decode_inbound_message(provider, msg.data)
                    buffer.append({"subject": SHARED_CONFIG_SUBJECT, "payload": decoded})
                except Exception as exc:
                    print(f"capture-drop config.get: {exc}", file=sys.stderr)

            subs.append(await nc.subscribe(SHARED_CONFIG_SUBJECT, cb=capture))

            async def respond(msg):
                try:
                    decode_inbound_message(provider, msg.data)
                    if msg.reply:
                        await nc.publish(msg.reply, encode_outbound_message(provider, FIXTURE_SHARED_CONFIG))
                except Exception as exc:
                    print(f"responder-drop config.get: {exc}", file=sys.stderr)

            # same queue as the real BE wiring (primebrick-api)
            subs.append(await nc.subscribe(SHARED_CONFIG_SUBJECT, queue="primebrick-api", cb=respond))
            await nc.flush()
        elif mode == "silent":
            async def silent(msg):
                # never replies — the caller must hit the timeout path — but
                # captures the request: wire truth that it was published.
                try:
                    decoded = decode_inbound_message(provider, msg.data)
                    buffer.append({"subject": SHARED_CONFIG_SUBJECT, "payload": decoded})
                except Exception as exc:
                    print(f"capture-drop config.get: {exc}", file=sys.stderr)

            subs.append(await nc.subscribe(SHARED_CONFIG_SUBJECT, cb=silent))
            await nc.flush()
        # mode "none" — nothing mounted: the 503 no-responder path

        threw = False
        fetched = None
        try:
            fetched = await fetch_shared_config(nc, provider)
        except Exception:
            threw = True
        return {
            "kind": "returned",
            "fetched": fetched,
            "threw": threw,
            "request_frames": list(buffer),
        }
    finally:
        for sub in subs:
            try:
                await sub.unsubscribe()
            except Exception:
                pass
        await nc.close()


async def execute_config_changed(input_data):
    nc, provider = await wire_nats()
    try:
        state = {"received": False, "payload": None}

        async def handler(payload):
            state["received"] = True
            state["payload"] = payload

        sub = await subscribe_config_changed(nc, provider, handler)
        await nc.flush()
        try:
            await nc.publish(
                CONFIG_CHANGED_SUBJECT,
                encode_outbound_message(provider, {"keys": input_data.get("keys") or []}),
            )
            deadline = asyncio.get_running_loop().time() + 5
            while not state["received"] and asyncio.get_running_loop().time() < deadline:
                await asyncio.sleep(0.05)
            return {"kind": "returned", "received": state["received"], "payload": state["payload"]}
        finally:
            await sub.unsubscribe()
    finally:
        await nc.close()


async def execute_scenario(input_data):
    op = input_data["op_kind"]
    if op.startswith("loader_"):
        return await execute_loader(input_data)
    if op == "fetch_shared":
        return await execute_fetch_shared(input_data)
    if op == "config_changed":
        return await execute_config_changed(input_data)
    raise RuntimeError(f"unknown op_kind {op}")


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "config-resolution-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            raw = asyncio.run(execute_scenario(req["input"]))
            # Wire-truth projection is applied ONLY to values that actually
            # crossed the ext-json wire: loader outcomes are pure in-process
            # values (plain numbers in the TS reference too — never revived
            # as bigint), while NATS scenario outcomes carry wire-revived ints.
            outcome = raw if req["input"]["op_kind"].startswith("loader_") else describe_value(raw)
            resp = {"id": req["id"], "ok": True, "output": {"k": "config-resolution-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
