"""
entity-meta-merge-testee (python) — thin stdin/stdout adapter over the
python wire-meta merge machinery under test (primebrick-v3-dal-py). The
fixture entity is mirrored in the python declaration vocabulary — the SAME
shape the TS fixture class carries; the input authored fragment travels
verbatim. Reports raw outcomes — never masks, never judges.
"""
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
# dal → core dependency is architectural (wire concerns live in core-py):
# the seq-bound derivation pulls sequence_bound_uuid → primebrick_core.sequence
# — same sibling-path pattern as authoring-parity/config-resolution testees.
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
for src, probe in ((_IMPL_SRC, "primebrick_dal"), (_CORE_SRC, "primebrick_core")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

# The merge machinery under test — the W1 surface closing the circular
# entity-meta measurement. Absent module = the RED this wave exists to close.
try:
    from primebrick_dal.meta_merge import with_column_constraints  # noqa: E402
    from primebrick_dal.entity import Column, EntityDecl  # noqa: E402
except ImportError as exc:
    print(f"testee fatal: meta merge machinery missing — {exc}", file=sys.stderr)
    sys.exit(2)


def fixture_entity(key: str):
    """Mirror of tools/meta-merge-fixture.ts in the python declaration
    vocabulary — merge_item: canonical audit+deletable family, three domain
    columns; merge_secured: the same family plus the FLE vocabulary (a cold
    secured text column and a hot+personal secured one)."""
    if key == "merge_item":
        return EntityDecl(
            entity_class="MergeItemEntity",
            table="merge_items",
            schema="fixture",
            columns=(
                Column("id", "bigint", key=True),
                Column("uuid", "text", unique=True, nullable=False),
                Column("name", "varchar", length=120, nullable=False),
                Column("note", "text", nullable=True),
                Column("enabled", "boolean", nullable=False, default_sql="true"),
                Column("created_at", "timestamptz", nullable=False, audit="created_at"),
                Column("created_by", "text", nullable=False, audit="created_by"),
                Column("updated_at", "timestamptz", nullable=False, audit="updated_at"),
                Column("updated_by", "text", nullable=False, audit="updated_by"),
                Column("version", "int4", nullable=False, audit="version"),
                Column("deleted_at", "timestamptz", nullable=True, deletable="deleted_at"),
                Column("deleted_by", "text", nullable=True, deletable="deleted_by"),
            ),
            domain_columns=("name", "note", "enabled"),
        )
    if key == "merge_secured":
        return EntityDecl(
            entity_class="MergeSecuredEntity",
            table="merge_secured_items",
            schema="fixture",
            columns=(
                Column("id", "bigint", key=True),
                Column("uuid", "text", unique=True, nullable=False),
                Column("name", "varchar", length=120, nullable=False),
                Column("note", "text", nullable=True),
                Column("secret_note", "text", nullable=True, field_secured=True),
                Column("hot_note", "text", nullable=True, field_secured=True, secured_hot=True, personal_data=True),
                Column("created_at", "timestamptz", nullable=False, audit="created_at"),
                Column("created_by", "text", nullable=False, audit="created_by"),
                Column("updated_at", "timestamptz", nullable=False, audit="updated_at"),
                Column("updated_by", "text", nullable=False, audit="updated_by"),
                Column("version", "int4", nullable=False, audit="version"),
                Column("deleted_at", "timestamptz", nullable=True, deletable="deleted_at"),
                Column("deleted_by", "text", nullable=True, deletable="deleted_by"),
                # piece 7.5 — the TS meta collection auto-injects the system-owned
                # write-once erasure marker on any entity carrying secured columns.
                # The mirror declares the injected fact explicitly (the python
                # declaration-plane auto-injection is the derivation-surface wave,
                # ledgered); emission order is contract: the injection lands last.
                Column("anonymized_at", "timestamptz", nullable=True, write_once=True),
            ),
            domain_columns=("name", "note", "secret_note", "hot_note"),
        )
    if key == "merge_seq":
        return EntityDecl(
            entity_class="MergeSeqEntity",
            table="merge_seq_items",
            schema="fixture",
            columns=(
                Column("id", "bigint", key=True),
                Column("uuid", "text", unique=True, nullable=False),
                Column("name", "varchar", length=120, nullable=False),
                # the sequence-bound column — mirror of the TS fixture's
                # @SequenceField({pattern, step 1n, start 1n}) @Column varchar(30)
                Column("doc_number", "varchar", length=30, nullable=True, sequence={"pattern": "INV-{seq:5}", "step": 1, "start": 1}),
                Column("created_at", "timestamptz", nullable=False, audit="created_at"),
                Column("created_by", "text", nullable=False, audit="created_by"),
                Column("updated_at", "timestamptz", nullable=False, audit="updated_at"),
                Column("updated_by", "text", nullable=False, audit="updated_by"),
                Column("version", "int4", nullable=False, audit="version"),
                Column("deleted_at", "timestamptz", nullable=True, deletable="deleted_at"),
                Column("deleted_by", "text", nullable=True, deletable="deleted_by"),
            ),
            domain_columns=("name", "doc_number"),
        )
    if key == "merge_ref":
        return EntityDecl(
            entity_class="MergeRefEntity",
            table="merge_ref_items",
            schema="fixture",
            columns=(
                Column("id", "bigint", key=True),
                Column("uuid", "text", unique=True, nullable=False),
                Column("name", "varchar", length=120, nullable=False),
                # the two @Ref-declared uuid columns — mirror of the TS fixture's
                # @Column({pgType:"uuid"}) @Ref("customer") / @Ref("local_address").
                # The merge derives type:"ref" + ref.entity from these class facts;
                # authored depends_on must survive verbatim on top of them.
                Column("customer_uuid", "uuid", nullable=True, ref_entity="customer"),
                Column("local_address_uuid", "uuid", nullable=True, ref_entity="local_address"),
                Column("created_at", "timestamptz", nullable=False, audit="created_at"),
                Column("created_by", "text", nullable=False, audit="created_by"),
                Column("updated_at", "timestamptz", nullable=False, audit="updated_at"),
                Column("updated_by", "text", nullable=False, audit="updated_by"),
                Column("version", "int4", nullable=False, audit="version"),
                Column("deleted_at", "timestamptz", nullable=True, deletable="deleted_at"),
                Column("deleted_by", "text", nullable=True, deletable="deleted_by"),
            ),
            domain_columns=("name", "customer_uuid", "local_address_uuid"),
        )
    raise RuntimeError(f"unknown fixture entity {key}")


def format_error(exc: Exception):
    js_name = getattr(exc, "js_name", None) or getattr(type(exc), "js_name", None)
    code = getattr(exc, "code", None) or getattr(type(exc), "code", None)
    if js_name:
        return f"{js_name}: {exc}", code
    return f"{type(exc).__name__}: {exc}", code


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "meta-merge-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            inp = req["input"]
            try:
                merged = with_column_constraints(inp["authored"], fixture_entity(inp["entity"]))
                outcome = {"kind": "returned", "result": merged}
            except Exception as exc:
                error_text, error_code = format_error(exc)
                outcome = {"kind": "thrown", "error": error_text, "error_code": error_code}
            resp = {"id": req["id"], "ok": True, "output": {"k": "meta-merge-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req["id"], "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
