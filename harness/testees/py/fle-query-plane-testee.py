"""
fle-query-plane-testee (python) — thin stdin/stdout adapter over the python
entity-service composition layer under test (primebrick-v3-dal-py), exercising
the FLE RAM query plane: fixture entity with hot+cold secured columns, fixed-DEK
fake custody, arrangement ciphertext replayed verbatim from the frozen golden
SQL. The fixture scaffolding (schema DDL, arrangement, composition) mirrors
tools/fle-query-plane-fixture.ts contractually; the implementation under test
is the python composition layer, imported from the sibling checkout SOURCE —
never a copy. Reports raw outcomes — never masks, never judges.

Mirror notes (contractual, never drift):
- the fixture entity declares what the TS class + auto-derivation yield:
  anonymized_at is explicit here because the hand-written decl IS the
  derivation output shape (write-once, instant, timestamptz, nullable);
- the meta passed to the service is the COMPOSED meta (with_column_constraints)
  — production-faithful (config-entries.meta.ts precedent), never the authored
  fragment bare;
- the fake custody mirrors the TS fixed-DEK fake byte-exactly: sha256 of the
  fixture namespace, zero storage interaction.
"""
import hashlib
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
if not (_IMPL_SRC / "primebrick_dal").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))
# the FLE machinery resolves primebrick_core (ext-json codec + field crypto)
# from the sibling checkout SOURCE — same freshness doctrine as the dal:
# never the baked image copy, never a versioned dependency.
sys.path.insert(0, str(_CORE_SRC))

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
except ImportError as exc:
    print(f"testee fatal: entity service composition layer missing — {exc}", file=sys.stderr)
    sys.exit(2)

import psycopg  # noqa: E402

FLE_QP_SCHEMA = "fabric_spec_fle_qp"
FLE_QP_ACTOR = "fixture-actor"

# the fixed fixture DEK — sha256 of the fixture namespace, byte-identical
# derivation to the TS fixture (crypto.createHash sha256 hex digest bytes).
FIXTURE_DEK = hashlib.sha256(b"fle-query-plane-fixture-dek").digest()


class FakeCustody:
    """Mirror of the TS fixtureCustody — fixed-DEK resolution, zero storage
    interaction. resolve_dek is the python custody-port shape (W-FLE.3)."""

    def resolve_dek(self, schema, subject, execute):
        return FIXTURE_DEK


def fixture_entity():
    """Mirror of FleQueryItemEntity — canonical audit+deletable skeleton plus
    the three secured columns across the query-power spectrum. anonymized_at
    is explicit: the hand-written decl IS what the TS auto-derivation yields
    (piece 7.5 — write-once, instant-typed, timestamptz, nullable)."""
    return EntityDecl(
        entity_class="FleQueryItemEntity",
        table="fle_query_items",
        schema=FLE_QP_SCHEMA,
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
            Column("secret_number", "int4", nullable=True, field_secured=True, secured_hot=True),
            Column("cold_note", "text", nullable=True, field_secured=True),
        ),
        domain_columns=(
            Column("name", "varchar", length=255, nullable=False),
            Column("active", "boolean", nullable=False, default_sql="true"),
            Column("secret_text", "text", nullable=True, field_secured=True, secured_hot=True),
            Column("secret_number", "int4", nullable=True, field_secured=True, secured_hot=True),
            Column("cold_note", "text", nullable=True, field_secured=True),
        ),
    )


def fixture_composed_meta(entity):
    """Mirror of FLE_QP_META composed through with_column_constraints — the
    production-faithful shape the service consumes in real bricks."""
    authored = {
        "entity": "fle_query_item",
        "translation_key": "fle_query_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": "fixture.entities.fle_query_item.fields.name", "type": "text", "order": 10},
            {"key": "active", "label_key": "fixture.entities.fle_query_item.fields.active", "type": "boolean", "order": 20},
            {"key": "secret_text", "label_key": "fixture.entities.fle_query_item.fields.secret_text", "type": "text", "order": 30},
            {"key": "secret_number", "label_key": "fixture.entities.fle_query_item.fields.secret_number", "type": "number", "order": 40},
            {"key": "cold_note", "label_key": "fixture.entities.fle_query_item.fields.cold_note", "type": "text", "order": 50},
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]},
    }
    return with_column_constraints(authored, entity)


# bigint representation doctrine (column-pg-io.ts:199) — plus the codec
# doctrine of this surface: python int IS the JS bigint analog (ext-json
# roundtrip materializes integer scalars as bigint), so the deserialized
# secured numeric column tags exactly like the audit version column.
def bigint_keys(entity):
    return {c.name for c in entity.columns if c.audit_type == AUDIT_VERSION} | {"secret_number"}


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
    conn.execute(f'DROP SCHEMA IF EXISTS "{FLE_QP_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{FLE_QP_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{FLE_QP_SCHEMA}".fle_query_items (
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
        CREATE UNIQUE INDEX fle_query_items_uuid_idx ON "{FLE_QP_SCHEMA}".fle_query_items (uuid);
        CREATE TABLE "{FLE_QP_SCHEMA}".fle_query_items_pii (
          entity_uuid   uuid NOT NULL PRIMARY KEY,
          secret_text   text,
          secret_number text,
          cold_note     text
        );
        '''
    )


def make_describer(entity):
    bigints = bigint_keys(entity)

    def describe_value(value, key=None):
        if key in bigints and isinstance(value, int) and not isinstance(value, bool):
            return {"k": "bigint", "v": str(value)}
        if value is None or isinstance(value, bool):
            return value
        if isinstance(value, datetime):
            return {"k": "instant", "v": js_iso(value)}
        if isinstance(value, Decimal):
            return {"k": "decimal", "v": f"{value}d"}
        if isinstance(value, dict):
            return {k: describe_value(v, k) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [describe_value(x) for x in value]
        return value

    def describe_result(result):
        out = {}
        for k, v in result.items():
            if k == "total" and isinstance(v, int):
                out[k] = {"k": "bigint", "v": str(v)}
            elif k == "rows":
                out[k] = [{rk: describe_value(rv, rk) for rk, rv in row.items()} for row in v]
            else:
                out[k] = describe_value(v, k)
        return out

    return describe_result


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
    (the brick never closes its dal connection until shutdown). The RAM index
    registry is process-global and its execute channels capture this conn;
    scenario-scoped connections would poison the registry with dead channels
    (measured: numeric cases re-warming on a closed conn)."""
    global _CONN
    if _CONN is None or _CONN.closed:
        _CONN = psycopg.connect(read_connection_string(), autocommit=True)
    return _CONN


def execute_scenario(scenario):
    conn = shared_connection()
    try:
        reset_schema(conn)
        for stmt in scenario.get("arrange", {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", FLE_QP_SCHEMA))
        conn.execute(f'SET search_path TO "{FLE_QP_SCHEMA}"')
        entity = fixture_entity()
        service = make_entity_service(
            conn,
            entity=entity,
            meta=fixture_composed_meta(entity),
            actor=lambda: FLE_QP_ACTOR,
            fle_custody=FakeCustody(),
        )
        describe_result = make_describer(entity)
        try:
            result = service.list(scenario["op"].get("query", {}))
            return {"kind": "returned", "result": describe_result(result)}
        except Exception as exc:
            error_text, error_code = format_error(exc)
            return {"kind": "thrown", "error": error_text, "error_code": error_code}
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{FLE_QP_SCHEMA}" CASCADE')
        except Exception:
            pass


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "fle-query-plane-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "fle-query-plane-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req["id"], "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
