"""
sql-testee (python) — thin stdin/stdout adapter over the REAL python DAL
implementation under test (primebrick-v3-dal-py). Per harness/testee-protocol.md:
materialize tagged descriptors, delegate SQL generation to the implementation,
report the transcript verbatim. Zero judgment here — the runner alone decides.

The implementation is imported from the sibling checkout SOURCE — mirroring
the TS testee doctrine ("the implementation is the input, never a copy").
"""

import json
import sys
from pathlib import Path

# Windows console is cp1252 by default — the protocol carries unicode SQL
# text, so stdio must be utf-8 regardless of platform defaults.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_IMPL_SRC / "primebrick_dal" / "sqlgen.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_dal import entity_by_name, generate  # noqa: E402


def materialize(desc):
    """Tagged descriptor → native python value (same doctrine as the
    ext-json testee: bigint → int, object order preserved)."""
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
        return {key: materialize(item) for key, item in v.items()}
    raise ValueError(f"unknown descriptor kind: {k}")


def describe(value):
    """Native python value → tagged descriptor. float IS the number-typed
    analog (integer-typed slots coerce to float in the generators, mirroring
    the TS reference where those positions hold JS numbers); plain int is
    the bigint analog. bool BEFORE int — the isinstance(True, int) trap."""
    if value is None:
        return {"k": "null"}
    if isinstance(value, bool):
        return {"k": "bool", "v": value}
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


def handle(req):
    if req.get("op") != "sql-generate":
        raise ValueError(f"unsupported op {req.get('op')}")
    inp = req["input"]
    entity = entity_by_name(inp["entity"])
    operation = inp["operation"]
    args = {key: materialize(item) for key, item in inp["args"].items()}
    actor = args.pop("actor", None)
    steps = generate(entity, operation, args, actor)
    transcript = [
        {"sql": sql, "params": [describe(p) for p in params]}
        for sql, params in steps
    ]
    return {"k": "sql-transcript", "v": transcript}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            print(json.dumps({"id": None, "ok": False, "error": f"bad request json: {exc}"}), flush=True)
            continue
        try:
            out = handle(req)
            print(json.dumps({"id": req.get("id"), "ok": True, "output": out}), flush=True)
        except Exception as exc:  # the protocol wants the error verbatim — never a crash
            print(json.dumps({"id": req.get("id"), "ok": False, "error": f"{type(exc).__name__}: {exc}"}), flush=True)


if __name__ == "__main__":
    main()
