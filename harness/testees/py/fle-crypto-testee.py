"""
fle-crypto-testee (python) — thin stdin/stdout adapter over the REAL python
implementation under test (primebrick_core.field_crypto). Per
harness/testee-protocol.md: execute and report, never judge. Errors are
reported as "<ClassName>: <message>" — the exact TS String(err) shape — so
the harness judges error-class parity across languages.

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
if not (_IMPL_SRC / "primebrick_core" / "field_crypto.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_core.field_crypto import open_field_value, seal_field_value  # noqa: E402


def protocol_json_dumps(obj) -> str:
    """Protocol-level JSON emission — harness transport, not the
    implementation under test; stdlib json is correct here."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "seal":
            wire = seal_field_value(bytes.fromhex(i["key_hex"]), i["subject"], i["plaintext"])
            return {"id": rid, "ok": True, "output": {"k": "wire", "v": wire}}

        if op == "open":
            plaintext = open_field_value(bytes.fromhex(i["key_hex"]), i["wire"])
            return {"id": rid, "ok": True, "output": {"k": "text", "v": plaintext}}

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
