"""
iana-pair-testee (python) — thin stdin/stdout adapter over the REAL python
validation stack for the datetime/zone pair-validation surface. Per
harness/testee-protocol.md iana-pair-run op.

Mirror of the TS reference testee: same fixture shape (the appointments
entity — starts_at instant + starts_at_tz zone partner, iana_of binding),
same two-level outcome projection (core check_entity_fields raw issues +
http entity_field_validator throw/return shape), same deterministic
string-only contract. The served meta derives through
with_column_constraints — class facts, never hand-authored.

Implementation resolution mirrors write-testee.py: the lane checkouts are
mounted read-only into the conformance container; sys.path insertion is
freshness doctrine (the harness measures the post-merge implementation,
never a stale copy).
"""

import json
import os
import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

# freshness doctrine — the implementation resolves from the sibling
# checkouts SOURCE (write-testee.py pattern): parents[4] is the workspace
# root inside the conformance container mount, never a copy. dal-py imports
# primebrick_core since the sequence engine merge and this surface consumes
# primebrick_sdk directly, so ALL THREE siblings must ride sys.path.
from pathlib import Path  # noqa: E402

_ROOT = Path(__file__).resolve().parents[4]
for sibling in ("primebrick-v3-dal-py", "primebrick-v3-core-py", "primebrick-v3-sdk-py"):
    src = _ROOT / sibling / "src"
    if not src.is_dir():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    if str(src) not in sys.path:
        sys.path.insert(0, str(src))

# ── fixture entity — mirror of tools/iana-pair-fixture.ts: the measured unit
#    is the REAL enforcement stack, exactly as wired into every entity router
#    by default. Both levels consume the SAME served meta derived through
#    with_column_constraints (the datetime_iana_toggle fact is a class
#    binding — authoring it is drift). ─────────────────────────────────────
from primebrick_dal.authoring import Auditable, column, entity, key  # noqa: E402
from primebrick_dal.meta_merge import with_column_constraints  # noqa: E402


@entity("iana_appointments")
class IanaAppointmentEntity(Auditable):
    uuid: str = key(pg_type="uuid")
    title: str = column(length=255, nullable=False)
    starts_at: str | None = column(pg_type="timestamptz", nullable=True)
    starts_at_tz: str | None = column(pg_type="text", nullable=True, iana_of="starts_at")


IANA_DECL = IanaAppointmentEntity.__entity_decl__

AUTHORED_META = {
    "entity": "iana_appointment",
    "translation_key": "iana_appointment",
    "entities_ns": "fixture",
    "uid": "uuid",
    "display_field": "title",
    "columns": [
        {"key": "title", "label_key": "fixture.entities.iana_appointment.fields.title", "type": "text", "order": 10},
        {"key": "starts_at", "label_key": "fixture.entities.iana_appointment.fields.starts_at", "type": "datetime", "order": 20},
        {"key": "starts_at_tz", "label_key": "fixture.entities.iana_appointment.fields.starts_at_tz", "type": "text", "order": 30},
    ],
    "table": {
        "default_view": "table",
        "default_sort": {"key": "updated_at", "dir": "desc"},
        "default_page_size": 25,
        "page_size_options": [25],
    },
}


def served_meta():
    import copy

    return with_column_constraints(copy.deepcopy(AUTHORED_META), IANA_DECL)


def execute_scenario(scenario):
    """Mirror of executeIanaPairScenario — both enforcement levels over the
    SAME served meta. Deterministic by construction: issues are plain string
    arrays, the http error shape is the exact ValidationError wire contract."""
    from primebrick_core.field_validation import check_entity_fields
    from primebrick_sdk.entity_field_validator import entity_field_validator

    meta = served_meta()
    partial = scenario["op"].get("phase") == "update"
    wire_entity = scenario["op"].get("entity") or {}

    # ── core level — the raw predicate outcome. ─────────────────────────
    issues = check_entity_fields(meta, wire_entity, partial=partial)

    # ── http level — the wired validator envelope/throw shape. ──────────
    validator = entity_field_validator(meta, partial=partial)
    try:
        result = validator({"entity": wire_entity})
        http = {"kind": "returned", "result": result}
    except Exception as err:
        http = {
            "kind": "thrown",
            "error": f"{getattr(err, 'name', type(err).__name__)}: {err}",
            "error_code": getattr(err, "internal_code", None),
            "issues": (getattr(err, "extra", None) or {}).get("issues"),
        }
    return {"core": {"issues": issues}, "http": http}


def handle(req):
    if req.get("op") != "iana-pair-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "iana-pair-outcome", "v": execute_scenario(req["input"])}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            out = handle(req)
            resp = {"id": req["id"], "ok": True, "output": out}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
