"""
signature-ed25519-testee (python) — thin stdin/stdout adapter over the REAL
python implementation under test (primebrick_core.ed25519). Per
harness/testee-protocol.md: execute and report, never judge.
Ops: derive-public / sign / verify / fingerprint — hex transport.

The implementation is imported from the sibling checkout SOURCE — mirroring
the TS testee doctrine ("the implementation is the input, never a copy").
"""

import json
import sys
from pathlib import Path

# Windows console is cp1252 by default — the protocol carries unicode text,
# so stdio must be utf-8 regardless of platform defaults.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
if not (_IMPL_SRC / "primebrick_core" / "ed25519.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_core.ed25519 import (  # noqa: E402
    derive_public,
    sign,
    verify,
    fingerprint_hex,
)


def protocol_json_dumps(obj) -> str:
    """Protocol-level JSON emission — harness transport, not the
    implementation under test; stdlib json is correct here."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "derive-public":
            pub = derive_public(bytes.fromhex(i["seed_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "hex", "v": pub.hex()}}

        if op == "sign":
            sig = sign(bytes.fromhex(i["seed_hex"]), bytes.fromhex(i["message_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "hex", "v": sig.hex()}}

        if op == "verify":
            outcome = verify(
                bytes.fromhex(i["pub_hex"]),
                bytes.fromhex(i["message_hex"]),
                bytes.fromhex(i["sig_hex"]),
            )
            return {"id": rid, "ok": True, "output": {"k": "bool", "v": outcome}}

        if op == "fingerprint":
            fp = fingerprint_hex(bytes.fromhex(i["pub_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "string", "v": fp}}

        return {"id": rid, "ok": False, "error": f"unknown op {op!r}"}
    except Exception as exc:  # outcomes reported verbatim — never judged
        return {"id": rid, "ok": False, "error": f"{type(exc).__name__}: {exc}"}


def main() -> None:
    for line in sys.stdin:
        if not line.strip():
            continue
        req = json.loads(line)
        sys.stdout.write(protocol_json_dumps(handle(req)) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
