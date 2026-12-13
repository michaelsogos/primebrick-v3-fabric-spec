"""
type-mapping-testee (python) — thin stdin/stdout adapter over the REAL python
type-mapping implementation under test (primebrick-v3-dal-py typemap.py).
Zero judgment here — the runner alone decides.

Descriptor vocabulary extended for this surface: decimal/instant/vector/bytea
join the base kinds. Python doctrine: number→float, bigint→int,
decimal→Decimal, instant→aware datetime UTC, bytea→bytes, vector→Vector.
"""

import base64
import json
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_IMPL_SRC / "primebrick_dal" / "typemap.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_dal.typemap import (  # noqa: E402
    Vector, dec, driver_parse, hydrate, to_param, to_wire,
)


def _iso_millis(dt: datetime) -> str:
    """JS toISOString shape — always milliseconds, always Z."""
    utc = dt.astimezone(timezone.utc)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def describe(value):
    if value is None:
        return {"k": "null"}
    if isinstance(value, bool):
        return {"k": "bool", "v": value}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    if isinstance(value, datetime):
        return {"k": "instant", "v": _iso_millis(value)}
    if isinstance(value, Vector):
        return {"k": "vector", "v": list(value.values)}
    if isinstance(value, (bytes, bytearray)):
        return {"k": "bytea", "v": base64.b64encode(bytes(value)).decode("ascii")}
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


def materialize(desc):
    k = desc["k"]
    v = desc.get("v")
    if k == "bigint":
        return int(v)
    if k == "number":
        return float(v)
    if k == "string":
        return v
    if k == "bool":
        return v
    if k == "null":
        return None
    if k == "decimal":
        return dec(str(v)[:-1] if str(v).endswith("d") else str(v))
    if k == "instant":
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).astimezone(timezone.utc)
    if k == "vector":
        return Vector(v)
    if k == "bytea":
        return base64.b64decode(v)
    if k == "array":
        return [materialize(item) for item in v]
    if k == "object":
        return {key: materialize(item) for key, item in v.items()}
    raise ValueError(f"unknown descriptor kind: {k}")


def handle(req):
    if req.get("op") != "type-map":
        raise ValueError(f"unsupported op {req.get('op')}")
    inp = req["input"]
    section = inp["section"]
    if section == "driver":
        return {"k": "type-value", "v": describe(driver_parse(inp.get("oid") or 999999, inp["pg_type"], inp["wire"], inp.get("tz")))}
    if section == "hydrate":
        return {"k": "type-value", "v": describe(hydrate(inp["pg_type"], materialize(inp["input"])))}
    if section == "param":
        return {"k": "type-value", "v": describe(to_param(inp["pg_type"], materialize(inp["input"])))}
    if section == "wire":
        return {"k": "type-value", "v": describe(to_wire(materialize(inp["input"])))}
    if section == "neg":
        try:
            dec(str(inp["input"]))
            return {"k": "type-value", "v": {"k": "null"}}  # accepted — runner fails it
        except Exception as exc:
            return {"k": "type-error", "v": f"{type(exc).__name__}: {exc}"}
    raise ValueError(f"unknown section {section}")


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
        except Exception as exc:
            print(json.dumps({"id": req.get("id"), "ok": False, "error": f"{type(exc).__name__}: {exc}"}), flush=True)


if __name__ == "__main__":
    main()
