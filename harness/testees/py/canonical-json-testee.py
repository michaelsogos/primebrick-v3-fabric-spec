"""
canonical-json-testee (python) — thin stdin/stdout adapter over the REAL
python implementation under test (primebrick_core.canonical_json). Per
harness/testee-protocol.md: execute and report, never judge.

Op: canonicalize — input is the encoded JSON tree (bigint leaves tagged
{"k":"bigint","v":"<digits>"}, float leaves tagged {"k":"float","v":"<decimal>"};
python has one integer type, so bigint materializes as plain int — the
coherence is free). Output: the canonical string, byte-exact comparison
stays in the harness.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
if not (_IMPL_SRC / "primebrick_core" / "canonical_json.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_core.canonical_json import canonical_json  # noqa: E402


def materialize(node):
    """Reconstruct the value from its vector encoding — tagged leaves become
    their typed values, everything else passes through recursively."""
    if isinstance(node, dict):
        if set(node.keys()) == {"k", "v"} and node.get("k") == "bigint":
            return int(node["v"])
        if set(node.keys()) == {"k", "v"} and node.get("k") == "float":
            return float(node["v"])
        return {key: materialize(child) for key, child in node.items()}
    if isinstance(node, list):
        return [materialize(child) for child in node]
    return node


def protocol_json_dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "canonicalize":
            value = materialize(i.get("value"))
            canonical = canonical_json(value)
            return {"id": rid, "ok": True, "output": {"k": "string", "v": canonical}}
        return {"id": rid, "ok": False, "error": f"unknown op {op!r}"}
    except Exception as exc:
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
