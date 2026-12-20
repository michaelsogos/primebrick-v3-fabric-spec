"""http-provenance-testee (python) — thin stdin/stdout adapter over the REAL
python http-provenance units (http_signing / nonce_cache). Pure surface:
fixture inputs, fixture-fake keys, no broker. The testee reports raw
outcomes projected onto the golden contract shape — never masks, never
judges. Mirrors tools/http-provenance-fixture.ts scenario semantics exactly:
the TS fixture executes the reference units, this testee executes the python
port — same inputs, same outcome shapes, judgment belongs to the runner.
"""

import asyncio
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
for src, probe in ((_SDK_SRC, "primebrick_sdk/http_signing.py"),):
    if not (src / probe).exists():
        print(f"testee fatal: http provenance machinery missing — no module at {src / probe}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from primebrick_sdk.http_signing import (  # noqa: E402
    SIGNING_HEADERS,
    AuthSignError,
    build_canonical,
    open_sensitive_headers,
    reset_http_signing_for_test,
    sign_internal_request,
    verify_internal_request,
)
from primebrick_sdk.nonce_cache import is_nonce_replay, reset_nonce_cache_for_test  # noqa: E402
from primebrick_sdk.message_key_provider import (  # noqa: E402
    MessageKeyProvider,
    set_message_key_provider,
)

FIXTURE_PART_B_GEN1 = "FIXTURE-FAKE-parteB-http-provenance-gen1"
FIXTURE_PART_B_GEN2 = "FIXTURE-FAKE-parteB-http-provenance-gen2"

_wired = False


async def ensure_wiring():
    global _wired
    if _wired:
        return
    async def reader():
        return {"generation": 2, "generations": {"1": FIXTURE_PART_B_GEN1, "2": FIXTURE_PART_B_GEN2}}
    provider = MessageKeyProvider(reader)
    await provider.refresh()
    set_message_key_provider(provider)
    _wired = True


async def rewiring_drop_keys_restore():
    async def reader():
        return {"generation": 2, "generations": {"1": FIXTURE_PART_B_GEN1, "2": FIXTURE_PART_B_GEN2}}
    provider = MessageKeyProvider(reader)
    await provider.refresh()
    set_message_key_provider(provider)


def project_error(e):
    return {
        "error": str(e),
        "error_code": getattr(e, "internal_code", None),
    }


async def execute(input_):
    await ensure_wiring()
    op = input_.get("op_kind")

    if op == "canonical":
        canonical = build_canonical(
            method=input_.get("method") or "GET",
            path=input_.get("path") or "/",
            timestamp=input_.get("timestamp") or "0",
            nonce=input_.get("nonce") or "",
            body=input_.get("body"),
            sealed=input_.get("sealed") or "",
        )
        return {"kind": "returned", "canonical": canonical}

    if op == "sign":
        reset_http_signing_for_test()
        if input_.get("drop_keys"):
            set_message_key_provider(None)
        try:
            headers = sign_internal_request(
                service=input_.get("service") or "spec",
                method=input_.get("method") or "GET",
                path=input_.get("path") or "/",
                body=input_.get("body"),
                sensitive_headers=input_.get("sensitive_headers"),
                nonce=input_.get("nonce"),
                timestamp=int(input_["timestamp"]) if input_.get("timestamp") is not None else None,
            )
            has_sensitive = bool(input_.get("sensitive_headers"))
            if not has_sensitive:
                return {"kind": "returned", "headers": headers}
            roundtrip = None
            try:
                verified = await verify_internal_request(
                    method=input_.get("method") or "GET",
                    path=input_.get("path") or "/",
                    body=input_.get("body"),
                    get_header=lambda n: headers.get(n),
                    now=int(input_.get("timestamp") or "0"),
                )
                roundtrip = {"service": verified["service"], "sensitive_headers": verified["sensitive_headers"]}
            except Exception as e:
                roundtrip = {"verify_error": str(e)}
            return {
                "kind": "returned",
                "structural": {
                    "service": headers.get("x-pb-service"),
                    "keygen": headers.get("x-pb-keygen"),
                    "timestamp": headers.get("x-pb-timestamp"),
                    "nonce": headers.get("x-pb-nonce"),
                    "signature_length": len(headers.get("x-pb-signature") or ""),
                    "sealed_present": isinstance(headers.get("x-pb-sealed"), str) and "." in (headers.get("x-pb-sealed") or ""),
                },
                "roundtrip": roundtrip,
            }
        except Exception as e:
            return {"kind": "returned", **project_error(e)}
        finally:
            if input_.get("drop_keys"):
                await rewiring_drop_keys_restore()

    if op == "verify":
        reset_http_signing_for_test()
        reset_nonce_cache_for_test()
        headers = input_.get("headers") or {}

        async def replay_gate(service, nonce):
            return input_.get("nonce_replay") is True

        try:
            verified = await verify_internal_request(
                method=input_.get("method") or "GET",
                path=input_.get("path") or "/",
                body=input_.get("body"),
                get_header=lambda n: headers.get(n),
                is_nonce_replay=replay_gate,
                now=input_.get("now"),
            )
            return {
                "kind": "returned",
                "service": verified["service"],
                "sensitive_headers": verified["sensitive_headers"],
                "error": None,
                "error_code": None,
            }
        except Exception as e:
            return {"kind": "returned", "service": None, "sensitive_headers": None, **project_error(e)}

    if op == "open":
        reset_http_signing_for_test()
        try:
            headers = open_sensitive_headers(input_.get("blob") or "", input_.get("generation") or 2)
            return {"kind": "returned", "headers": headers, "error": None, "error_code": None}
        except Exception as e:
            return {"kind": "returned", "headers": None, **project_error(e)}

    if op == "nonce_memory":
        reset_nonce_cache_for_test()
        results = []
        for _ in range(input_.get("calls") or 2):
            results.append(await is_nonce_replay(input_.get("service") or "spec", input_.get("nonce") or "n"))
        return {"kind": "returned", "results": results}

    raise ValueError(f"unknown op_kind {op}")


async def main():
    loop_in = asyncio.StreamReader()
    protocol = asyncio.StreamReaderProtocol(loop_in)
    await asyncio.get_running_loop().connect_read_pipe(lambda: protocol, sys.stdin)

    while True:
        line = await loop_in.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "http-provenance-run":
                raise ValueError(f"unknown op {req.get('op')}")
            outcome = await execute(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "http-provenance-outcome", "v": outcome}}
        except Exception as e:
            resp = {"id": req.get("id"), "ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


asyncio.run(main())
sys.exit(0)
