"""
ext-json-testee (python) — thin stdin/stdout adapter over the REAL python
implementation under test. Per harness/testee-protocol.md: materialize
tagged descriptors, delegate serialization/parsing to the implementation,
report outcomes verbatim. Zero judgment here — the runner alone decides.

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
if not (_IMPL_SRC / "primebrick_core" / "ext_json.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_core.ext_json import dumps, loads, RFC7807StatusInt  # noqa: E402


def materialize(desc):
    """Tagged descriptor → native python value. `bigint` descriptors become
    python int (arbitrary precision natively — never a float). Number
    descriptors pass through as the json module produced them (int for
    integral values, float otherwise) — the wire form is identical by
    contract, so no type ceremony is needed on this direction."""
    k = desc["k"]
    v = desc.get("v")
    if k == "bigint":
        return int(v)
    if k == "number":
        return v
    if k == "string":
        return v
    if k == "bool":
        return v
    if k == "null":
        return None
    if k == "array":
        return [materialize(item) for item in v]
    if k == "object":
        # insertion order of the descriptor IS the intended wire order —
        # python dicts preserve it by construction
        return {key: materialize(item) for key, item in v.items()}
    raise ValueError(f"unknown descriptor kind: {k}")


def describe(value):
    """Native python value → tagged descriptor, object keys in wire order.
    bool BEFORE int (python isinstance(True, int) trap). RFC7807StatusInt is
    the number-typed integer of spec §7; plain int is the bigint analog."""
    if value is None:
        return {"k": "null"}
    if isinstance(value, bool):
        return {"k": "bool", "v": value}
    if isinstance(value, RFC7807StatusInt):
        return {"k": "number", "v": int(value)}
    if isinstance(value, int):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, float):
        return {"k": "number", "v": value}
    if isinstance(value, str):
        return {"k": "string", "v": value}
    if isinstance(value, (list, tuple)):
        return {"k": "array", "v": [describe(item) for item in value]}
    if isinstance(value, dict):
        return {"k": "object", "v": {key: describe(item) for key, item in value.items()}}
    raise ValueError(f"cannot describe value of type {type(value).__name__}")


def protocol_json_dumps(obj) -> str:
    """Protocol-level JSON emission. NOTE: this is harness transport, not the
    implementation under test — using the stdlib here is correct because the
    protocol itself is plain JSON. ensure_ascii=False preserves unicode text
    verbatim; compact separators keep lines tight."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def main() -> int:
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        rid = req.get("id")
        op = req.get("op")
        try:
            if op == "ser":
                wire = dumps(materialize(req["input"]))
                resp = {"id": rid, "ok": True, "output": {"k": "wire", "v": wire}}
            elif op == "des":
                value = loads(req["input"]["v"])
                resp = {"id": rid, "ok": True, "output": describe(value)}
            else:
                resp = {"id": rid, "ok": False, "error": f"unknown op {op!r}"}
        except Exception as exc:  # outcomes reported verbatim — never judged
            resp = {"id": rid, "ok": False, "error": f"{type(exc).__name__}: {exc}"}
        sys.stdout.write(protocol_json_dumps(resp) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
