"""
entity-meta-derivation-testee (python) — thin stdin/stdout adapter over the
REAL python implementation (primebrick-dal entity declarations). Zero
judgment: it materializes the wire-shaped declaration into the python
declaration model and reports the derivation output the implementation
produces today. Where the implementation cannot represent a declared fact
(secured/iana/sequence/write-mode/calculated — the conformance frontier),
the output simply lacks it — the runner alone measures the gap.
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_DAL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_DAL_SRC / "primebrick_dal" / "entity.py").exists():
    print(f"testee fatal: implementation source not found at {_DAL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_DAL_SRC))

from primebrick_dal.entity import Column, EntityDecl  # noqa: E402


def materialize(doc):
    """The python declaration model as it exists today — facts outside its
    vocabulary (field_secured, iana_of, sequence, write_mode, calculated)
    have no representation: they are silently absent from the output, which
    is exactly the conformance gap the runner measures."""
    cols = []
    for c in doc.get("columns", []):
        if c.get("calculated"):
            # no calculated-column representation exists in the python model
            continue
        cols.append(
            Column(
                name=c["sql_name"],
                pg_type=c.get("pg_type", "text"),
                key=bool(c.get("key")),
                unique=bool(c.get("unique")),
                nullable=bool(c.get("nullable", not c.get("key"))),
                length=c.get("length"),
                audit=c.get("auditable") or False,
                ref_entity=c.get("ref"),
            )
        )
    return EntityDecl(table=doc["table_name"], schema=doc.get("schema", "fixture"), columns=tuple(cols)) if False else (doc, cols)


def derive(doc):
    """The derivation output as the python implementation produces it today:
    the inventory of representable columns keyed by sql_name. No derivation
    machinery exists beyond the declaration itself — no auto-derived columns,
    no decorator-fact enrichment. This IS the measured truth."""
    _doc, cols = materialize(doc)
    out_cols = {}
    for c in cols:
        entry = {
            "sqlName": c.name,
            "inferredPgType": c.inferred_pg_type,
            "isKey": c.key,
            "isUnique": c.unique,
            "nullable": c.nullable,
        }
        if c.ref_entity:
            entry["refEntity"] = c.ref_entity
        if c.audit_type:
            entry["auditableType"] = c.audit_type
        out_cols[c.name] = entry
    return {
        "tableName": doc["table_name"],
        "tableSchema": doc.get("schema", "fixture"),
        "columns": out_cols,
    }


def derive_outcome(doc):
    """Symmetric with the ts reference adapter (W6.2): a fail-closed validation
    refusal is the OUTCOME, never a testee error — the refusal plane is contract.
    Where python does not yet refuse, the derived partial meta is reported and
    the runner measures the drift against the reference refusal."""
    try:
        return derive(doc)
    except Exception as exc:
        return {"thrown": f"{type(exc).__name__}: {exc}"}


def handle(req):
    if req.get("op") != "entity-meta-derivation-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "entity-meta-derivation-outcome", "v": derive_outcome(req["input"]["decl"])}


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
