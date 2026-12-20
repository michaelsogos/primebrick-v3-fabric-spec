"""boot-orchestration-testee (python) — thin stdin/stdout adapter.

Plays the same driver role as the TS fixture: BE-role wiring on the isolated
fixture broker (config.get responder, register ack, lifecycle capture), spawn
the python boot-entry subprocess, collect outcome + wire frames + exit code.
Reports raw outcomes — never masks, never judges.
"""

import asyncio
import json
import os
import subprocess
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

from primebrick_sdk.nats_events import MessageKeyProvider  # noqa: E402
from primebrick_sdk.service_registrar import decode_inbound_message, encode_outbound_message  # noqa: E402

LIFECYCLE_NATS_URL = os.environ.get("LIFECYCLE_NATS_URL", "nats://127.0.0.1:4229")
FIXTURE_PART_B = "FIXTURE-FAKE-parteB-lifecycle-surface"
# vault-hint scenarios: the scripted rotation flips the service-side vault to
# generation 2 — the driver must decode frames sealed with EITHER generation,
# exactly like a live BE inside the retained key window.
FIXTURE_PART_B_GEN2 = "FIXTURE-FAKE-parteB-gen2-vault-hint"
ENTRY_DIR = Path(__file__).resolve().parents[3] / "tools" / "fixtures" / "boot-orchestration"

SCENARIO_PORTS = {
    "boot-happy": 39881,
    "shutdown": 39882,
    "degraded": 39883,
    "remediation": 39884,
    "unbranded": 39885,
    "no-vault": 39886,
    "vault-hint-matching": 39887,
    "vault-hint-foreign-scope": 39888,
    "vault-hint-foreign-name": 39890,
    "vault-hint-loss": 39891,
}


def raw_envelope_gen(data):
    """plaintext envelope generation tag — wire truth, readable without the key."""
    try:
        parsed = json.loads(bytes(data).decode("utf-8"))
        gen = parsed.get("gen") if isinstance(parsed, dict) else None
        return gen if isinstance(gen, int) else None
    except Exception:
        return None


async def wire_driver(buffer):
    async def fixture_reader():
        return {"generation": 1, "generations": {"1": FIXTURE_PART_B, "2": FIXTURE_PART_B_GEN2}}

    provider = MessageKeyProvider(fixture_reader)
    await provider.refresh()
    nc = await nats.connect(LIFECYCLE_NATS_URL)

    async def capture(msg):
        try:
            decoded = decode_inbound_message(provider, msg.data)
            buffer.append({"subject": msg.subject, "payload": decoded, "gen": raw_envelope_gen(msg.data)})
            if msg.reply:
                answer = {"telemetry": {"enabled": False}} if msg.subject == "config.get" else {"registered": True}
                await nc.publish(msg.reply, encode_outbound_message(provider, answer))
        except Exception as exc:
            print(f"capture-drop {msg.subject}: {exc}", file=sys.stderr)

    for subject in ("service.register", "service.heartbeat", "service.unregister", "config.get", "probe.vault-hint"):
        await nc.subscribe(subject, cb=capture)
    await nc.flush()
    return nc, provider


async def execute_boot_scenario(input_data, wiring):
    scenario = input_data["scenario"]
    buffer = wiring["buffer"]
    port = SCENARIO_PORTS.get(scenario, 39889)
    frames_before = len(buffer)

    # stale trace files must never leak across runs
    trace_file = ENTRY_DIR / f"trace-{port}.jsonl"
    try:
        trace_file.unlink()
    except FileNotFoundError:
        pass

    env = dict(os.environ)
    env["BOOT_SCENARIO"] = scenario
    env["BOOT_HTTP_PORT"] = str(port)
    env["BOOT_NATS_URL"] = LIFECYCLE_NATS_URL

    python_bin = os.environ.get("PRIMEBRICK_PYTHON_BIN", sys.executable)
    proc = subprocess.Popen(
        [python_bin, "boot-entry.py"],
        cwd=str(ENTRY_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )

    outcome_json = None
    stdout_buf = ""

    async def collect():
        nonlocal outcome_json, stdout_buf
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 45
        while loop.time() < deadline:
            if proc.stdout is None:
                break
            line = await loop.run_in_executor(None, proc.stdout.readline)
            if not line:
                break
            stdout_buf += line
            marker = line[line.find("BOOT-OUTCOME:"):] if "BOOT-OUTCOME:" in line else None
            if marker:
                try:
                    outcome_json = json.loads(marker[len("BOOT-OUTCOME:"):].strip())
                except Exception:
                    outcome_json = {"parse_error": True}

    collector = asyncio.ensure_future(collect())
    timeout_budget = 50
    loop = asyncio.get_running_loop()
    start = loop.time()
    while loop.time() - start < timeout_budget:
        if outcome_json is not None and (scenario != "shutdown" or proc.poll() is not None):
            break
        if proc.poll() is not None and outcome_json is None:
            break
        await asyncio.sleep(0.1)

    if outcome_json is None:
        if proc.poll() is None:
            proc.kill()
        collector.cancel()
        return {
            "scenario": scenario,
            "boot_error": "TIMEOUT: no BOOT-OUTCOME within budget",
            "trace": [],
            "onready_count": 0,
            "probes": {},
            "register_payload": None,
            "heartbeat_health": None,
            "exit_code": None,
            "spawn_error": stdout_buf[-600:],
        }

    # let the wire settle so register/heartbeat/unregister frames land
    if proc.poll() is None:
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            proc.kill()
    await asyncio.sleep(2.5 if scenario == "shutdown" else 1.5)
    collector.cancel()

    frames = buffer[frames_before:]
    register = next((f for f in frames if f["subject"] == "service.register"), None)
    heartbeat = next((f for f in frames if f["subject"] == "service.heartbeat"), None)

    file_trace: list = []
    try:
        file_trace = [json.loads(ln) for ln in trace_file.read_text(encoding="utf-8").strip().split("\n") if ln]
        trace_file.unlink()
    except FileNotFoundError:
        pass

    reg_payload = None
    if register is not None:
        payload = register["payload"]
        endpoints = payload.get("endpoints") or {}
        reg_payload = {
            "code": payload.get("code"),
            "service_version": payload.get("service_version"),
            "base_url": payload.get("base_url"),
            "part_of": payload.get("part_of"),
            "endpoint_keys": sorted(endpoints.keys()),
            "entities": endpoints.get("entities"),
            "event_subjects": [e.get("subject") for e in (endpoints.get("events", {}).get("emits") or [])],
        }

    result = {
        "scenario": scenario,
        "boot_error": outcome_json.get("boot_error"),
        "trace": file_trace or outcome_json.get("trace", []),
        "onready_count": outcome_json.get("onready_count", 0),
        "probes": outcome_json.get("probes", {}),
        "register_payload": reg_payload,
        "heartbeat_health": (heartbeat["payload"].get("checks") if heartbeat else None),
        "exit_code": proc.returncode,
        "spawn_error": None,
    }
    if scenario.startswith("vault-hint"):
        result["probe_frames"] = [
            {"gen": f.get("gen"), "payload": f["payload"]} for f in frames if f["subject"] == "probe.vault-hint"
        ]
    return result


async def main() -> None:
    buffer: list = []
    nc, provider = await wire_driver(buffer)
    wiring = {"buffer": buffer}
    loop = asyncio.get_running_loop()

    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "boot-orchestration-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            output = await execute_boot_scenario(req["input"], wiring)
            resp = {"id": req["id"], "ok": True, "output": {"k": "boot-orchestration-outcome", "v": output}}
        except Exception as err:
            resp = {"id": req.get("id"), "ok": False, "error": str(err)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    asyncio.run(main())
