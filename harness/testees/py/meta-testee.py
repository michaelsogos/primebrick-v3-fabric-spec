"""
meta-testee (python) — thin stdin/stdout adapter over the REAL python sdk
implementation under test (primebrick-v3-sdk-py). The entity-meta assembly
is declaration-as-data in the implementation; this adapter serves it
verbatim. Zero judgment here — the runner alone decides.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-sdk-py" / "src"
if not (_IMPL_SRC / "primebrick_sdk" / "entity_meta.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_sdk import TEST_ITEM_META  # noqa: E402


def handle(req):
    if req.get("op") != "meta-serve":
        raise ValueError(f"unsupported op {req.get('op')}")
    if req["input"]["entity"] != "test_item":
        raise ValueError(f"unknown entity {req['input']['entity']}")
    return {"k": "entity-meta", "v": TEST_ITEM_META}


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
