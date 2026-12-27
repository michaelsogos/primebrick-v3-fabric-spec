"""
field-value-validation-testee (python) — thin stdin/stdout adapter over the
REAL python implementation under test (primebrick-core-py field_validation
check_entity_fields). Inputs are the language-neutral contract shape; the
adapter materializes tagged descriptors into native python values (int for
bigint — python int IS the arbitrary-precision integer), delegates, reports
outcomes verbatim. Zero judgment here — the runner alone decides.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
if not (_IMPL_SRC / "primebrick_core").is_dir():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

try:
    from primebrick_core.field_validation import check_entity_fields  # noqa: E402
except ImportError as exc:
    check_entity_fields = None
    _IMPORT_ERROR = str(exc)
else:
    _IMPORT_ERROR = None


def materialize(desc):
    """Tagged descriptor -> native python value. bigint materializes as int
    (the python arbitrary-precision integer); every other kind is the json
    native. Anything beyond this codec is the implementation under test."""
    if not isinstance(desc, dict) or "k" not in desc:
        return desc
    k = desc["k"]
    v = desc.get("v")
    if k == "null":
        return None
    if k == "bigint":
        return int(v)
    if k == "number":
        # JS number — the non-bigint numeric type: materializes as float so
        # the implementation can mirror typeof distinctions exactly (wire
        # integers travel tagged-bigint and land as python int).
        return float(v)
    if k == "string":
        return v
    if k == "bool":
        return v
    if k == "array":
        return [materialize(item) for item in v]
    if k == "object":
        return {key: materialize(sub) for key, sub in v.items()}
    return desc


def handle(req):
    if req.get("op") != "validate":
        raise ValueError(f"unsupported op {req.get('op')}")
    if check_entity_fields is None:
        return {"v": {"__testee_import_error__": _IMPORT_ERROR}}
    inp = req["input"]
    entity = materialize(inp["entity"])
    existing = materialize(inp["existing"]) if "existing" in inp else None
    issues = check_entity_fields(
        inp["meta"],
        entity,
        partial=inp.get("partial") is True,
        existing=existing,
    )
    return {"v": {"issues": issues}}


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        req = json.loads(line)
        try:
            out = handle(req)
            resp = {"id": req["id"], "ok": True, "output": out}
        except Exception as exc:  # report, never judge
            resp = {"id": req["id"], "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
