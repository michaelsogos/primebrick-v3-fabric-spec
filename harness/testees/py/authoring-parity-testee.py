# authoring-parity-testee (python port) — the entity-authoring-parity
# surface, measured through the REAL python authoring layer
# (primebrick_dal.authoring — W-DX.1). The entities below are the python
# mirror of the TS census entities — the SAME logical entities declared in
# the python native decorated-class form. The measured parity IS the
# permanent condemnation: any drift in either authoring chain fails here.
#
# Protocol: one JSON object per stdin line {"id","op","input"}, one JSON per
# stdout line {"id","ok","output"} — authoring-project / authoring-projection.
import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_IMPL_SRC / "primebrick_dal" / "authoring.py").exists():
    print(f"testee fatal: authoring source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

# the authoring chain resolves primebrick_core.sequence at import time
# (W-SEQNOW.1 — the sequence engine lives in core-py): the core sibling
# checkout must ride sys.path too, same freshness doctrine (write-testee
# carries the same two-line repair since the FLE waves).
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
sys.path.insert(0, str(_CORE_SRC))

from primebrick_dal.authoring import Auditable, Deletable, EntityBase, column, entity, key  # noqa: E402


# ── census entity 1 — full capability, mirror of the TS CustomerEntity ─────
@entity("customer", schema="crm")
class CustomerEntity(Auditable, Deletable):
    uuid: UUID = key(pg_type="uuid")
    vat_number: str = column(length=100, nullable=False, unique=True)
    notes: str | None = column(nullable=True)
    label: str = column(nullable=False)
    line_count: int = column(nullable=False)
    active: bool = column(nullable=False)
    placed_at: datetime = column(nullable=False)


# ── census entity 2 — audit-only composition (hard delete) ─────────────────
@entity("api_key", schema="iam")
class ApiKeyEntity(Auditable):
    uuid: UUID = key(pg_type="uuid")
    prefix: str = column(length=16, nullable=False)


# ── census entity 3 — capability-free composition ──────────────────────────
@entity("telemetry", schema="ops")
class TelemetryEntity(EntityBase):
    uuid: UUID = key(pg_type="uuid")
    payload: dict = column(nullable=False)


PARITY_ENTITIES = {
    "customer": CustomerEntity,
    "apikey": ApiKeyEntity,
    "telemetry": TelemetryEntity,
}


def project(cls):
    """The canonical parity projection — the same vocabulary the TS fixture
    projects: per-column facts + assembly order. pg_type renders the folded
    storage type (varchar(N) with length) exactly as the TS chain does."""
    decl = cls.__entity_decl__
    columns = []
    for c in decl.columns:
        columns.append({
            "name": c.name,
            "pg_type": c.inferred_pg_type,
            "nullable": c.nullable,
            "key": c.key,
            "unique": c.unique,
            "audit": c.audit_type,
            "deletable": c.deletable_type,
            "ref": c.ref_entity,
            "default_sql": c.effective_default_sql,
            "length": c.length,
        })
    return {
        "entity_class": decl.entity_class,
        "table": decl.table,
        "schema": decl.schema,
        "columns": columns,
    }


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req["op"] != "authoring-project":
                raise ValueError(f"unknown op {req['op']}")
            cls = PARITY_ENTITIES.get(req["input"]["entity"])
            if cls is None:
                raise ValueError(f"unknown census entity {req['input']['entity']}")
            resp = {"id": req["id"], "ok": True, "output": {"k": "authoring-projection", "v": project(cls)}}
        except Exception as e:
            resp = {"id": req.get("id"), "ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp, default=str) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
