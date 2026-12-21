"""service-lifecycle-testee (python) — thin stdin/stdout adapter over the REAL
python ServiceRegistrar against the dedicated fixture broker. The testee plays
the same BE-role capture as the reference fixture: subscribe the fixed lifecycle
subjects, unseal frames with fixture key material, answer service.register with
a sealed ack. It reports raw outcomes — never masks, never judges.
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
for src, probe in ((_SDK_SRC, "primebrick_sdk/service_registrar.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

import nats  # noqa: E402

# PROTOCOL HYGIENE (mirrors the TS reference testee): sdk lifecycle logger
# suppressed through its own legitimate control — level "error" (error/warn
# go to stderr by construction; stdout stays pristine for the protocol).
from primebrick_sdk.logger import set_log_options  # noqa: E402

set_log_options({"level": "error"})

from primebrick_sdk.nats_events import MessageKeyProvider  # noqa: E402
from primebrick_sdk.service_registrar import (  # noqa: E402
    SERVICE_SUBJECTS,
    ServiceRegistrar,
    decode_inbound_message,
    encode_outbound_message,
)

LIFECYCLE_NATS_URL = os.environ.get("LIFECYCLE_NATS_URL", "nats://127.0.0.1:4229")
FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface"
LIFECYCLE_SUBJECTS = (
    SERVICE_SUBJECTS["REGISTER"],
    SERVICE_SUBJECTS["HEARTBEAT"],
    SERVICE_SUBJECTS["UNREGISTER"],
)


def describe_value(value):
    """Wire-truth projection: every integer-valued number that crossed ext-json
    revives as bigint in the reference model. Python ints are that same wire
    truth, so the tagged descriptor is applied here exactly like the TS fixture."""
    if isinstance(value, bool) or value is None or isinstance(value, (str, float)):
        return value
    if isinstance(value, int):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, list):
        return [describe_value(v) for v in value]
    if isinstance(value, dict):
        return {k: describe_value(v) for k, v in value.items()}
    return str(value)


async def wait_for_frames(buffer, subject, count, timeout_seconds):
    deadline = asyncio.get_running_loop().time() + timeout_seconds
    while True:
        found = [f for f in buffer if f["subject"] == subject]
        if len(found) >= count or asyncio.get_running_loop().time() > deadline:
            return found
        await asyncio.sleep(0.05)


async def wire_fixture():
    async def fixture_reader():
        return {"generation": 1, "generations": {"1": FIXTURE_PART_B}}

    provider = MessageKeyProvider(fixture_reader)
    await provider.refresh()
    nc = await nats.connect(LIFECYCLE_NATS_URL)
    buffer = []

    async def capture(msg):
        try:
            decoded = decode_inbound_message(provider, msg.data)
            buffer.append({"subject": msg.subject, "payload": decoded})
            if msg.subject == SERVICE_SUBJECTS["REGISTER"] and msg.reply:
                await nc.publish(msg.reply, encode_outbound_message(provider, {"registered": True}))
        except Exception as exc:
            # undecodable frames are not fixture traffic — ignored, but never silently
            print(f"capture-drop {msg.subject}: {exc}", file=sys.stderr)

    subs = []
    for subject in LIFECYCLE_SUBJECTS:
        subs.append(await nc.subscribe(subject, cb=capture))
    await nc.flush()
    return nc, provider, buffer, subs


def scenario_config(raw_config):
    """Fixture input → python registrar config.

    The reference extraction input carries is_default/label_key in snake_case,
    while the TS constructor consumes isDefault/labelKey camelCase: those two
    keys therefore never reached the measured TS payload and are absent from
    every golden outcome. They are filtered here to reproduce the measured
    scenario truth exactly; the python implementation itself still supports
    the snake_case fields for real services.
    """
    cfg = dict(raw_config or {})
    cfg.pop("is_default", None)
    cfg.pop("label_key", None)
    merged = {
        "service_code": "lifecycle_spec",
        "base_url": "http://127.0.0.1:9999",
        "endpoints": {},
        "part_of": "spec",
        "service_version": "0.1.0",
        "name": "@primebrick/fabric-spec",
        **cfg,
    }
    merged["heartbeat_interval_ms"] = 60000
    return merged


async def execute_scenario(input_data):
    nc, provider, buffer, subs = await wire_fixture()
    registrar = None
    try:
        health_fn = None
        if input_data.get("with_health_check"):
            health_fn = lambda: {"http_healthy": True, "checks": {"fixture_probe": {"ok": True}}}

        op_kind = input_data["op_kind"]
        cfg = scenario_config(input_data.get("config"))
        if op_kind == "periodic_reregister":
            # compressed-time cadence, exact mirror of the TS fixture op:
            # the scenario timing is part of the OP semantics, never of the input
            cfg["heartbeat_interval_ms"] = 200

        registrar = ServiceRegistrar(
            nc,
            provider,
            cfg,
            health_fn,
            pkg_name="@primebrick/fabric-spec",
            capabilities=None,
        )

        if op_kind == "register":
            await registrar.register()
            frames = await wait_for_frames(buffer, SERVICE_SUBJECTS["REGISTER"], 1, 5)
            outcome = {"kind": "returned", "frames": frames}
        elif op_kind == "heartbeat":
            await registrar.register()
            buffer.clear()
            task = registrar.start_heartbeat()
            try:
                frames = await wait_for_frames(buffer, SERVICE_SUBJECTS["HEARTBEAT"], 1, 5)
                outcome = {
                    "kind": "returned",
                    "arrived_before_interval": len(frames) >= 1,
                    "frames": frames,
                }
            finally:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        elif op_kind == "unregister":
            await registrar.unregister()
            frames = await wait_for_frames(buffer, SERVICE_SUBJECTS["UNREGISTER"], 1, 5)
            outcome = {"kind": "returned", "frames": frames}
        elif op_kind == "periodic_reregister":
            # rendezvous-by-repetition contract (R.48): after the boot
            # registration, service.register frames must keep arriving on the
            # heartbeat cadence with NO external trigger at all. Count-based
            # waiting (never wall-clock windowing): two re-registration frames
            # within the timeout prove convergence structurally, on any host load.
            await registrar.register()
            buffer.clear()
            task = registrar.start_heartbeat()
            try:
                frames = await wait_for_frames(buffer, SERVICE_SUBJECTS["REGISTER"], 2, 8)
                outcome = {
                    "kind": "returned",
                    "converged_without_beacon": len(frames) >= 2,
                    "frames": frames,
                }
            finally:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        elif op_kind == "gateway_reconnect":
            # The inverted beacon contract (R.50 — mirror of the TS fixture):
            # the registrar must IGNORE a sealed gateway_online frame —
            # convergence is rendezvous-by-repetition only. Fixed 3s
            # observation window: absence cannot be count-based; a reacting
            # implementation fires within milliseconds, so the width is
            # empirical margin. This scenario never starts the heartbeat.
            await registrar.register()
            buffer.clear()
            await nc.publish(
                SERVICE_SUBJECTS["GATEWAY_ONLINE"],
                encode_outbound_message(provider, {"at": "2026-01-02T03:04:05.000Z"}),
            )
            await asyncio.sleep(3)
            frames = [f for f in buffer if f["subject"] == SERVICE_SUBJECTS["REGISTER"]]
            outcome = {
                "kind": "returned",
                "beacon_ignored": len(frames) == 0,
                "frames": frames,
            }
        else:
            raise RuntimeError(f"unknown op_kind {op_kind}")
        return describe_value(outcome)
    finally:
        if registrar is not None:
            await registrar.stop_heartbeat()
        for sub in subs:
            try:
                await sub.unsubscribe()
            except Exception:
                pass
        await nc.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "service-lifecycle-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_scenario(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "service-lifecycle-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
