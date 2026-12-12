"""
crypto-testee (python) — thin stdin/stdout adapter over the REAL python
implementation under test (primebrick_core.fabric_crypto). Per
harness/testee-protocol.md: execute and report, never judge. Key material
arrives as hex text (plain-input surface, no tagged descriptors).

The implementation is imported from the sibling checkout SOURCE — mirroring
the TS testee doctrine ("the implementation is the input, never a copy").
"""

import json
import sys
from pathlib import Path

# Windows console is cp1252 by default — the protocol carries unicode wire
# text, so stdio must be utf-8 regardless of platform defaults.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
if not (_IMPL_SRC / "primebrick_core" / "fabric_crypto.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_core.ext_json import dumps as ext_dumps, loads as ext_loads  # noqa: E402
from primebrick_core.fabric_crypto import (  # noqa: E402
    derive_message_key,
    open_envelope,
    seal_envelope,
)


def hex_to_bytes(text: str) -> bytes:
    return bytes.fromhex(text)


def protocol_json_dumps(obj) -> str:
    """Protocol-level JSON emission — harness transport, not the
    implementation under test; stdlib json is correct here."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "derive":
            key = derive_message_key(i["partA"], i["partB"], int(i["generation"]))
            return {"id": rid, "ok": True, "output": {"k": "hex", "v": key.hex()}}

        if op == "seal":
            # the plaintext arrives already serialized — the testee encrypts
            # the exact bytes, never re-serializes them itself
            envelope = seal_envelope(
                hex_to_bytes(i["key_hex"]),
                int(i["generation"]),
                i["plaintext"].encode("utf-8"),
                hex_to_bytes(i["iv_hex"]),
            )
            # the wire text is produced by the ext-json codec under test —
            # cross-surface contract reuse, never stdlib json
            return {"id": rid, "ok": True, "output": {"k": "wire", "v": ext_dumps(envelope)}}

        if op == "open":
            envelope = ext_loads(i["wire"])
            keys = {int(gen): hex_to_bytes(kh) for gen, kh in (i.get("keys") or {}).items()}
            opened = open_envelope(envelope, lambda gen: keys.get(gen))
            # re-serialization of {p,h} byte-exact — the round-trip contract
            wire = ext_dumps({"p": opened.payload, "h": opened.headers})
            return {"id": rid, "ok": True, "output": {"k": "wire", "v": wire}}

        return {"id": rid, "ok": False, "error": f"unknown op {op!r}"}
    except Exception as exc:  # outcomes reported verbatim — never judged
        return {"id": rid, "ok": False, "error": f"{type(exc).__name__}: {exc}"}


def main() -> int:
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        sys.stdout.write(protocol_json_dumps(handle(req)) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
