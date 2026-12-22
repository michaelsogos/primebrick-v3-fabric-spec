"""
dal-error-mapping-testee (python) — thin stdin/stdout adapter over the REAL
python sdk implementation under test (primebrick-v3-sdk-py dal_error_mapper).
Inputs are data-shaped error facts exactly like the extraction authored them;
the adapter materializes structural error objects (attribute carriers — the
python mirror of the TS object-with-code shape) and reports the mapper outcome.
Zero judgment here — the runner alone decides.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-sdk-py" / "src"
if not (_IMPL_SRC / "primebrick_sdk").is_dir():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

try:
    from primebrick_sdk.errors.dal_error_mapper import map_dal_error  # noqa: E402
except ImportError as exc:
    # RED witness — the port does not exist yet; report it as a testee-level
    # failure on every case rather than dying at import time.
    map_dal_error = None
    _IMPORT_ERROR = str(exc)
else:
    _IMPORT_ERROR = None


class _StructuralError(Exception):
    """The python mirror of the reference error shape: an exception carrying
    the stable `code` and optional `detail` attributes — exactly what the
    dal-py error vocabulary and the psycopg driver surface (via the seam)."""

    def __init__(self, message, code=None, detail=None):
        super().__init__(message or "")
        if code is not None:
            self.code = code
        if detail is not None:
            self.detail = detail


def build_error(input_):
    non_error = input_.get("non_error")
    if non_error == "string":
        return "a bare string failure"
    if non_error == "null-object":
        return None
    return _StructuralError(input_.get("message") or "", input_.get("code"), input_.get("detail"))


def handle(req):
    if req.get("op") != "map":
        raise ValueError(f"unsupported op {req.get('op')}")
    if map_dal_error is None:
        return {"k": "outcome", "v": {"__testee_import_error__": _IMPORT_ERROR}}
    inp = req["input"]
    err = build_error(inp.get("error") or {})
    mapped = map_dal_error(err, inp.get("instance"))
    return {"k": "outcome", "v": mapped}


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
