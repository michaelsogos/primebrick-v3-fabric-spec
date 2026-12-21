"""
fle-mesh-crypto-testee (python) — thin stdin/stdout adapter over the REAL
python implementation under test (primebrick_sdk.kms_mesh). Per
harness/testee-protocol.md: execute and report, never judge. Errors reported
as "<ClassName>: <message>" — the exact TS String(err) shape.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
if not (_IMPL_SRC / "primebrick_sdk" / "kms_mesh.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))
sys.path.insert(0, str(_CORE_SRC))

from primebrick_sdk.kms_mesh import (  # noqa: E402
    MeshRootStore,
    InternalKmsProvider,
    decode_mesh_window,
)


def mesh_with(entries: dict, sealed: bool) -> MeshRootStore:
    store = MeshRootStore()
    for gen, hexstr in entries.items():
        store.adopt_root(int(gen), bytes.fromhex(hexstr))
    if sealed:
        store.mark_anchor_sealed()
    return store


def protocol_json_dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "wrap":
            provider = InternalKmsProvider(mesh_with(i["roots"], bool(i.get("sealed"))))
            blob = provider.wrap(bytes.fromhex(i["plaintext_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "wire", "v": blob}}

        if op == "unwrap":
            provider = InternalKmsProvider(mesh_with(i["roots"], bool(i.get("sealed"))))
            plain = provider.unwrap(i["wrapped"])
            return {"id": rid, "ok": True, "output": {"k": "hex", "v": plain.hex()}}

        if op == "decode_window":
            window = decode_mesh_window(i["wire"])
            roots = {str(gen): material.hex() for gen, material in window.items()}
            current = max(window.keys()) if window else 0
            return {"id": rid, "ok": True, "output": {"k": "window", "v": json.dumps({"current_generation": current, "roots": roots})}}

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
