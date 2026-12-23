"""
fle-erasure-testee (python) — thin stdin/stdout adapter over the python
implementation under test (primebrick-v3-dal-py executor + entity-service),
exercising the FLE erasure circle (piece 9): REAL write path over the TRUE
python MeshDekCustody (provisioned on the documented in-memory mesh double —
adopt_root + mark_anchor_sealed public seam), the obliviate primitive under
test, REAL read/write paths post-oblio. The fixture scaffolding mirrors
tools/fle-erasure-fixture.ts contractually; the implementation under test is
the python dal, imported from the sibling checkout SOURCE — never a copy.
Reports raw outcomes — never masks, never judges.

Mirror notes (contractual, never drift):
- the fixture entity declares what the TS class + auto-derivation yield:
  anonymized_at is explicit here because the hand-written decl IS the
  derivation output shape (write-once, instant, timestamptz, nullable);
- the custody is the PRODUCTION python MeshDekCustody — never a fake: the
  crypto_keys destroy-check being measured is the real one, exactly like
  the TS side of the surface.
"""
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
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
_SDK_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-sdk-py" / "src"
for src in (_IMPL_SRC, _CORE_SRC, _SDK_SRC):
    if not src.exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))
sys.path.insert(0, str(_CORE_SRC))
sys.path.insert(0, str(_SDK_SRC))

try:
    from primebrick_dal.entity_service import make_entity_service  # noqa: E402
    from primebrick_dal.meta_merge import with_column_constraints  # noqa: E402
    from primebrick_dal.entity import (  # noqa: E402
        Column,
        EntityDecl,
        AUDIT_CREATED_AT,
        AUDIT_CREATED_BY,
        AUDIT_UPDATED_AT,
        AUDIT_UPDATED_BY,
        AUDIT_VERSION,
        DELETABLE_DELETED_AT,
        DELETABLE_DELETED_BY,
    )
    from primebrick_sdk.kms_mesh import MeshDekCustody, MeshRootStore  # noqa: E402
except ImportError as exc:
    print(f"testee fatal: composition layer missing — {exc}", file=sys.stderr)
    sys.exit(2)

import psycopg  # noqa: E402

FLE_ERA_SCHEMA = "fabric_spec_fle_era"
FLE_ERA_ACTOR = "fixture-actor"

# the fixture mesh root — 32 bytes of 7, byte-identical to the TS fixture
# double (never a secret: fixture data, scratch schema). The true custody
# chain runs over it, exactly like the TS side.
FIXTURE_ROOT = bytes([7] * 32)


def fixture_custody():
    """The PRODUCTION python custody over the documented in-memory mesh
    double — the destroy-check being measured is the real one."""
    store = MeshRootStore()
    store.adopt_root(1, FIXTURE_ROOT)
    store.mark_anchor_sealed()
    return MeshDekCustody(store)


def fixture_entity():
    """Mirror of FleErasureItemEntity — canonical audit+deletable skeleton
    plus two secured columns across the query-power spectrum (hot secret_text,
    cold cold_note). anonymized_at explicit: the hand-written decl IS what the
    TS auto-derivation yields."""
    return EntityDecl(
        entity_class="FleErasureItemEntity",
        table="fle_erasure_items",
        schema=FLE_ERA_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("name", "varchar", length=255, nullable=False),
            Column("active", "boolean", nullable=False, default_sql="true"),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
            Column("deleted_at", "timestamptz", deletable=DELETABLE_DELETED_AT, nullable=True),
            Column("deleted_by", "text", deletable=DELETABLE_DELETED_BY, nullable=True),
            Column("anonymized_at", "timestamptz", write_once=True, js_type="instant", nullable=True),
            Column("secret_text", "text", nullable=True, field_secured=True, secured_hot=True),
            Column("cold_note", "text", nullable=True, field_secured=True),
        ),
        domain_columns=(
            Column("name", "varchar", length=255, nullable=False),
            Column("active", "boolean", nullable=False, default_sql="true"),
            Column("secret_text", "text", nullable=True, field_secured=True, secured_hot=True),
            Column("cold_note", "text", nullable=True, field_secured=True),
        ),
    )


def fixture_composed_meta(entity):
    authored = {
        "entity": "fle_erasure_item",
        "translation_key": "fle_erasure_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": "fixture.entities.fle_erasure_item.fields.name", "type": "text", "order": 10},
            {"key": "active", "label_key": "fixture.entities.fle_erasure_item.fields.active", "type": "boolean", "order": 20},
            {"key": "secret_text", "label_key": "fixture.entities.fle_erasure_item.fields.secret_text", "type": "text", "order": 30},
            {"key": "cold_note", "label_key": "fixture.entities.fle_erasure_item.fields.cold_note", "type": "text", "order": 40},
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]},
    }
    return with_column_constraints(authored, entity)


def read_connection_string() -> str:
    import os
    import re
    env = os.environ.get("DATABASE_URL")
    if env:
        return env
    env_path = Path(__file__).resolve().parents[4] / "primebrick-dal-v3" / ".env"
    m = re.search(r"DATABASE_URL\s*=\s*(\S+)", env_path.read_text(encoding="utf-8"))
    if m:
        return m.group(1)
    raise RuntimeError("DATABASE_URL missing — fixture env undocumented")


def js_iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def reset_schema(conn) -> None:
    conn.execute(f'DROP SCHEMA IF EXISTS "{FLE_ERA_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{FLE_ERA_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{FLE_ERA_SCHEMA}".fle_erasure_items (
          id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid          uuid NOT NULL DEFAULT uuidv7(),
          name          varchar(255) NOT NULL,
          active        boolean NOT NULL DEFAULT true,
          anonymized_at timestamptz,
          created_at    timestamptz NOT NULL DEFAULT now(),
          created_by    text NOT NULL DEFAULT '',
          updated_at    timestamptz NOT NULL DEFAULT now(),
          updated_by    text NOT NULL DEFAULT '',
          version       integer NOT NULL DEFAULT 1,
          deleted_at    timestamptz,
          deleted_by    text
        );
        CREATE UNIQUE INDEX fle_erasure_items_uuid_idx ON "{FLE_ERA_SCHEMA}".fle_erasure_items (uuid);
        CREATE TABLE "{FLE_ERA_SCHEMA}".fle_erasure_items_pii (
          entity_uuid   uuid NOT NULL PRIMARY KEY,
          secret_text   text,
          cold_note     text
        );
        CREATE TABLE "{FLE_ERA_SCHEMA}".crypto_keys (
          subject_id   text NOT NULL PRIMARY KEY,
          wrapped_dek  text,
          created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
          destroyed_at timestamptz
        );
        '''
    )


# bigint representation doctrine — python int IS the JS bigint analog.
BIGINT_KEYS = {"version"}


def describe_value(value, key=None):
    if key in BIGINT_KEYS and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    import uuid as _uuid_mod
    if isinstance(value, _uuid_mod.UUID):
        # impedance point (psycopg materializes uuid objects, node-pg text):
        # the wire contract is the canonical text form — same conversion the
        # service DTO edge applies.
        return str(value)
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    if isinstance(value, dict):
        return {k: describe_value(v, k) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [describe_value(x) for x in value]
    return value


def describe_row(row):
    if row is None:
        return None
    return {k: describe_value(v, k) for k, v in row.items()}


def format_error(exc: Exception):
    sqlstate = getattr(exc, "sqlstate", None)
    if sqlstate is not None:
        diag = getattr(exc, "diag", None)
        primary = getattr(diag, "message_primary", None) if diag else None
        message = primary or str(exc).splitlines()[0]
        return f"error: {message}", sqlstate
    js_name = getattr(exc, "js_name", None) or getattr(type(exc), "js_name", None)
    code = getattr(exc, "code", None) or getattr(type(exc), "code", None)
    if js_name:
        return f"{js_name}: {exc}", code
    return f"{type(exc).__name__}: {exc}", code


_CONN = None


def shared_connection():
    """ONE long-lived connection per testee process — the production shape
    (the brick never closes its dal connection until shutdown)."""
    global _CONN
    if _CONN is None or _CONN.closed:
        _CONN = psycopg.connect(read_connection_string(), autocommit=True)
    return _CONN


def project_tables(conn):
    """Semantic projection — mirror of projectEraTables: same SELECTs, same
    column order (object key order is contract), same row ordering."""
    base = conn.execute(
        f'SELECT uuid, name, active, anonymized_at, version, deleted_at IS NOT NULL AS soft_deleted'
        f' FROM "{FLE_ERA_SCHEMA}".fle_erasure_items ORDER BY id'
    ).fetchall()
    # created_at of the key row is NOT projected — mirror of the TS fixture:
    # minted intra-step, its millisecond sharing with the base insert is
    # wall-clock luck no cross-step pacing fixes (the repeat-key-guard flake
    # was measured on exactly this column). Decorative for this surface —
    # the erasure facts are wrapped_present and destroyed_at.
    keys = conn.execute(
        f'SELECT subject_id, wrapped_dek IS NOT NULL AS wrapped_present, destroyed_at'
        f' FROM "{FLE_ERA_SCHEMA}".crypto_keys ORDER BY subject_id'
    ).fetchall()
    pii = conn.execute(
        f'SELECT entity_uuid, secret_text IS NOT NULL AS secret_text_present, cold_note IS NOT NULL AS cold_note_present'
        f' FROM "{FLE_ERA_SCHEMA}".fle_erasure_items_pii ORDER BY entity_uuid'
    ).fetchall()

    def rows_of(cur_rows, cols):
        # the bigint tagging is keyed on the RUNTIME-plane flavor (write echo
        # rows carry version as the int8 descriptor) — the table projection
        # reads the PHYSICAL int4, which the reference driver materializes as
        # a plain JS number. Keys are never passed here, so no key-driven
        # tagging can fire — mirror of describeValue's typeof-driven truth.
        out = []
        for r in cur_rows:
            row = {}
            for i, col in enumerate(cols):
                row[col] = describe_value(r[i])
            out.append(row)
        return out

    return {
        "base_rows": rows_of(base, ["uuid", "name", "active", "anonymized_at", "version", "soft_deleted"]),
        "crypto_keys": rows_of(keys, ["subject_id", "wrapped_present", "destroyed_at"]),
        "pii_rows": rows_of(pii, ["entity_uuid", "secret_text_present", "cold_note_present"]),
    }


def execute_scenario(scenario):
    conn = shared_connection()
    try:
        reset_schema(conn)
        for stmt in scenario.get("arrange", {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", FLE_ERA_SCHEMA))
        conn.execute(f'SET search_path TO "{FLE_ERA_SCHEMA}"')
        entity = fixture_entity()
        custody = fixture_custody()
        service = make_entity_service(
            conn,
            entity=entity,
            meta=fixture_composed_meta(entity),
            actor=lambda: FLE_ERA_ACTOR,
            fle_custody=custody,
        )
        saved = {}
        step_outcomes = []
        first_step = True
        for step in scenario.get("steps", []):
            try:
                # deterministic step pacing — mirror of the TS fixture
                # scaffolding: cross-step millisecond sharing must never be
                # wall-clock luck, or the count of distinct masked timestamp
                # tokens varies run to run and the frozen golden cannot hold.
                if not first_step:
                    conn.execute("SELECT pg_sleep(0.005)")
                first_step = False
                kind = step.get("kind")
                if kind == "add":
                    row = service.create(step.get("payload") or {})
                    if step.get("save_as"):
                        saved[step["save_as"]] = row
                    step_outcomes.append({"kind": "returned", "result": describe_row(row)})
                elif kind == "get":
                    ref = saved.get(step.get("uuid_from") or "")
                    uuid = str((ref or {}).get("uuid") or step.get("uuid_from") or "")
                    row = service.get(uuid)
                    if step.get("save_as"):
                        saved[step["save_as"]] = row
                    step_outcomes.append({"kind": "returned", "result": describe_row(row)})
                elif kind == "update":
                    ref = saved.get(step.get("uuid_from") or "")
                    uuid = str((ref or {}).get("uuid") or step.get("uuid_from") or "")
                    payload = dict(step.get("payload") or {})
                    if payload.get("version") == "$ref" and ref:
                        payload["version"] = ref.get("version")
                    row = service.update(uuid, payload)
                    if step.get("save_as"):
                        saved[step["save_as"]] = row
                    step_outcomes.append({"kind": "returned", "result": describe_row(row)})
                elif kind == "delete":
                    ref = saved.get(step.get("uuid_from") or "")
                    uuid = str((ref or {}).get("uuid") or step.get("uuid_from") or "")
                    row = service.delete(uuid, (ref or {}).get("version"))
                    if step.get("save_as"):
                        saved[step["save_as"]] = row
                    step_outcomes.append({"kind": "returned", "result": describe_row(row)})
                elif kind == "obliviate":
                    # the primitive under test inside ONE caller-owned
                    # transaction — mirror of the TS fixture (production shape:
                    # the domain op never runs the oblio in autocommit). The tx
                    # boundary makes now() transaction-time: every stamp of one
                    # oblio carries the SAME timestamp in every execution of
                    # every language — the autocommit variant made the
                    # distinct-timestamp count timing-dependent per
                    # millisecond, which the masked golden cannot freeze
                    # stably. Executor-level mirror of the reference
                    # Repository.obliviateRows batch shape.
                    from primebrick_dal.executor import obliviate_rows

                    refs = step.get("targets") or [step.get("uuid_from") or ""]
                    targets = [
                        {"schema": FLE_ERA_SCHEMA, "table": "fle_erasure_items", "uuid": str((saved.get(r) or {}).get("uuid") or r)}
                        for r in refs
                    ]
                    with conn.transaction():
                        obliviate_rows(conn, targets, actor=step.get("actor") or FLE_ERA_ACTOR)
                    step_outcomes.append({"kind": "returned", "result": None})
                elif kind == "inspect":
                    step_outcomes.append({"kind": "returned", "result": project_tables(conn)})
            except Exception as exc:
                error_text, error_code = format_error(exc)
                step_outcomes.append({"kind": "thrown", "error": error_text, "error_code": error_code})
        return {"steps": step_outcomes, "tables": project_tables(conn)}
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{FLE_ERA_SCHEMA}" CASCADE')
        except Exception:
            pass


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "fle-erasure-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "fle-erasure-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req["id"], "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
