"""
schema-ddl-generation-testee (python) — thin stdin/stdout adapter over the
REAL python implementation. Zero judgment: it executes the wire-shaped
declarations through the same chain the production consumption rides —
materialize_decl → derive_persistence_meta → build_entity_snapshot →
compare_snapshots against the empty database → build_sql_patch_from_meta_diff
— and reports the emission output the implementation produces.

The frontier truth, updated (W-DDL): the python schema-diff pipeline now
exists (primebrick_dal.schema_diff — the byte-faithful port of the reference
chain), so this adapter reports real bytes. The empty-patch era is closed:
the output here gains or loses substance ONLY through the implementation,
never by editing this adapter's honesty.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_DAL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_DAL_SRC / "primebrick_dal" / "schema_diff").exists():
    print(f"testee fatal: implementation source not found at {_DAL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_DAL_SRC))

# meta_derivation resolves primebrick_core.sequence at import time — the core
# sibling checkout rides sys.path too, same freshness doctrine.
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
sys.path.insert(0, str(_CORE_SRC))

from primebrick_dal.meta_derivation import derive_persistence_meta, materialize_decl  # noqa: E402
from primebrick_dal.schema_diff import (  # noqa: E402
    build_entity_snapshot,
    build_sql_patch_from_meta_diff,
    compare_snapshots,
)


def emit_outcome(inp):
    """The real chain — the same the shared fixture drives reference-side:
    creation plane (empty database), volatile generatedAt normalized."""
    metas = [derive_persistence_meta(materialize_decl(d)) for d in inp["decls"]]
    snap = build_entity_snapshot(metas, generated_at="2026-01-01T00:00:00.000Z")
    empty_db = {
        "version": 1,
        "generatedAt": "2026-01-01T00:00:00.000Z",
        "source": "database",
        "tables": {},
    }
    diff = compare_snapshots(snap, empty_db)
    # volatile normalization — compare_snapshots stamps its own real clock;
    # the timestamp is noise, never contract.
    diff["generatedAt"] = "NORMALIZED"
    return {"patch": build_sql_patch_from_meta_diff(snap, diff)}


def handle(req):
    if req.get("op") != "schema-ddl-generation-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "schema-ddl-generation-outcome", "v": emit_outcome(req["input"])}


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
