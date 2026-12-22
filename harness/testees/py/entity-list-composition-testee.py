"""
entity-list-composition-testee (python) — thin stdin/stdout adapter over the
python entity-service composition layer under test (primebrick-v3-dal-py).
The fixture scaffolding (schema DDL, arrangement, projection) mirrors
tools/list-composition-fixture.ts contractually; the implementation under
test is the composition layer, imported from the sibling checkout SOURCE —
never a copy. Reports raw outcomes — never masks, never judges.

W1.3 fidelity repair (2026-12-18): the service under test requires the entity
declaration + the authored meta fragment — the golden bytes prove it (the
search_in rejection embeds the entity class name and the meta-derived
allowlist, unreproducible otherwise). The mirror below declares the SAME
shape the TS fixture carries, in the python declaration vocabulary — the
exact doctrine the meta-merge testee already follows with fixture_entity().
The golden never changes: extraction runs through the TS reference path.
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
if not (_IMPL_SRC / "primebrick_dal").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))
# W-FLE.5 repair (debt disclosure): since W-FLE.3 executor.py imports
# field_write_path which resolves primebrick_core.ext_json — the core
# sibling checkout must ride sys.path too, same freshness doctrine.
# Without it the testee died at import and every measurement was
# vacuous ("no response from testee"), never the honest verdict.
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
sys.path.insert(0, str(_CORE_SRC))

# The composition layer under test — the W1 surface. Absent module = the RED
# this wave exists to close: the import failure IS the conformance signal.
try:
    from primebrick_dal.entity_service import make_entity_service  # noqa: E402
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

LIST_SCHEMA = "fabric_spec_list"
LIST_ACTOR = "fixture-actor"


def fixture_entity():
    """Mirror of tools/list-composition-fixture.ts ListItemEntity — canonical
    audit+deletable family, declaration ORDER contractual (the read projection
    emits physical columns in this order, minus the surrogate id)."""
    return EntityDecl(
        entity_class="ListItemEntity",
        table="list_items",
        schema=LIST_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("name", "varchar", length=255, nullable=False),
            Column("description", "text", nullable=True),
            Column("active", "boolean", nullable=False, default_sql="true"),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
            Column("deleted_at", "timestamptz", deletable=DELETABLE_DELETED_AT, nullable=True),
            Column("deleted_by", "text", deletable=DELETABLE_DELETED_BY, nullable=True),
        ),
        domain_columns=(
            Column("name", "varchar", length=255, nullable=False),
            Column("description", "text", nullable=True),
            Column("active", "boolean", nullable=False, default_sql="true"),
        ),
    )


def fixture_meta():
    """Mirror of LIST_ITEM_META — the authored UX fragment exactly as the TS
    fixture carries it: domain columns only, active opted out of search."""
    return {
        "entity": "list_item",
        "translation_key": "list_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": "fixture.entities.list_item.fields.name", "type": "text", "order": 10},
            {"key": "description", "label_key": "fixture.entities.list_item.fields.description", "type": "text", "order": 20, "nullable": True},
            {"key": "active", "label_key": "fixture.entities.list_item.fields.active", "type": "boolean", "order": 30, "searchable": False},
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [10, 25, 50]},
    }


# bigint representation doctrine (column-pg-io.ts:199): columns whose semantic
# pin is bigint — the VERSION audit column — plus the window COUNT total are
# bigint-tagged in the wire projection. Python ints are type-ambiguous, so the
# tagging applies the caller's column knowledge here, at the projection edge.
def bigint_keys(entity):
    return {c.name for c in entity.columns if c.audit_type == AUDIT_VERSION}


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
    """JS Date.prototype.toISOString semantics — millis, Z suffix."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def reset_schema(conn) -> None:
    conn.execute(f'DROP SCHEMA IF EXISTS "{LIST_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{LIST_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{LIST_SCHEMA}".list_items (
          id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid        uuid NOT NULL DEFAULT uuidv7(),
          name        varchar(255) NOT NULL,
          description text,
          active      boolean NOT NULL DEFAULT true,
          created_at  timestamptz NOT NULL DEFAULT now(),
          created_by  text NOT NULL DEFAULT '',
          updated_at  timestamptz NOT NULL DEFAULT now(),
          updated_by  text NOT NULL DEFAULT '',
          version     integer NOT NULL DEFAULT 1,
          deleted_at  timestamptz,
          deleted_by  text
        );
        CREATE UNIQUE INDEX list_items_uuid_idx ON "{LIST_SCHEMA}".list_items (uuid);
        '''
    )


def make_describer(entity):
    bigints = bigint_keys(entity)

    def describe_value(value, key=None):
        """Row/value projection mirroring the TS describeValue semantics —
        plus the bigint column-knowledge tagging: TS gets the tag for free
        from the runtime type, python applies the declaration fact."""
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
    """Same reference error vocabulary as write-testee: PG errors carry the
    bare server message + sqlstate; typed errors their contractual js_name."""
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


def execute_scenario(scenario):
    conn = psycopg.connect(read_connection_string(), autocommit=True)
    try:
        reset_schema(conn)
        for stmt in scenario.get("arrange", {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", LIST_SCHEMA))
        conn.execute(f'SET search_path TO "{LIST_SCHEMA}"')
        entity = fixture_entity()
        service = make_entity_service(
            conn,
            entity=entity,
            meta=fixture_meta(),
            actor=lambda: LIST_ACTOR,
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
            # teardown_sql — cleanup for arrange writes OUTSIDE the fixture
            # schema (e.g. public.service_registry rows), mirroring the TS
            # executor: same block, same finally position, same substitution.
            for stmt in scenario.get("arrange", {}).get("teardown_sql", []):
                conn.execute(stmt.replace("__SCHEMA__", LIST_SCHEMA))
            conn.execute(f'DROP SCHEMA IF EXISTS "{LIST_SCHEMA}" CASCADE')
        except Exception:
            pass
        conn.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "list-composition-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "list-composition-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req["id"], "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
