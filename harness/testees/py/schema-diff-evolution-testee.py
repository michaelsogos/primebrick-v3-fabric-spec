"""
schema-diff-evolution-testee (python) — thin stdin/stdout adapter over the
REAL python implementation. Zero judgment: it executes the wire-shaped
declarations plus the synthetic database snapshot document through the same
chain the production consumption rides — materialize_decl →
derive_persistence_meta → build_entity_snapshot → compare_snapshots against
the synthetic database → build_sql_patch_from_meta_diff — and reports the
diff outcome and emission bytes the implementation produces.

The contract truth: the schema-diff python module (primebrick_dal.schema_diff)
is the byte-faithful port of the reference chain — but it has never been
MEASURED against golden bytes before this surface existed. Whatever this
adapter reports is implementation truth, never adapter editing.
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

_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
sys.path.insert(0, str(_CORE_SRC))

from primebrick_dal.meta_derivation import derive_persistence_meta, materialize_decl  # noqa: E402
from primebrick_dal.schema_diff import (  # noqa: E402
    build_entity_snapshot,
    build_sql_patch_from_meta_diff,
    compare_snapshots,
)


def evolve_outcome(inp):
    """The real chain — the same the shared fixture drives reference-side:
    entity declarations vs the synthetic NON-empty database document,
    volatile generatedAt normalized."""
    metas = [derive_persistence_meta(materialize_decl(d)) for d in inp["decls"]]
    snap = build_entity_snapshot(metas, generated_at="2026-01-01T00:00:00.000Z")
    db_snap = {
        "version": 1,
        "generatedAt": "2026-01-01T00:00:00.000Z",
        "source": "database",
        "capturesDefaults": True,
        **inp["database"],
    }
    diff = compare_snapshots(snap, db_snap)
    # volatile normalization — compare_snapshots stamps its own real clock;
    # the timestamp is noise, never contract.
    diff["generatedAt"] = "NORMALIZED"
    return {"diff": diff, "patch": build_sql_patch_from_meta_diff(snap, diff)}


def handle(req):
    if req.get("op") != "schema-diff-evolution-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "schema-diff-evolution-outcome", "v": evolve_outcome(req["input"])}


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
        except Exception as exc:  # noqa: BLE001 — the adapter reports, never judges
            print(json.dumps({"id": req.get("id"), "ok": False, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
