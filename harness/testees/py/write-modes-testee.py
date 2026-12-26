"""
write-modes-testee (python) — thin stdin/stdout adapter over the REAL python
DAL executor and entity-service composition. Per harness/testee-protocol.md
write-modes-run op: execute the declared scenario against live PG, report
the raw captured outcome — never mask, never judge (positional volatile
masking is runner-side).

The fixture scaffolding (schema DDL, arrangement, table projection) mirrors
tools/write-modes-fixture.ts contractually; the implementation under test is
the python executor/composition, imported from the sibling checkout SOURCE —
never a copy.

W-WMODE.1 NOTE: the writeMode port landed — authoring carries the facts,
the executor enforces the freeze byte-exact, echoes/projections exclude
write-only, the audit funnel keeps bare facts-of-change. This adapter
declares the facts in both construction forms (decorated authoring +
manual EntityDecl) mirroring tools/write-modes-fixture.ts.
"""

import json
import re
import sys
from datetime import datetime
from decimal import Decimal
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_IMPL_SRC / "primebrick_dal" / "executor.py").exists():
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

import psycopg  # noqa: E402

from uuid import UUID  # noqa: E402

from primebrick_dal.authoring import Auditable, column, entity, key  # noqa: E402
from primebrick_dal.executor import (  # noqa: E402
    execute_add,
    execute_update,
    execute_find_by_uuid,
    write_meta_from_decl,
)
from primebrick_dal.entity_service import make_entity_service  # noqa: E402
from primebrick_dal.entity import (  # noqa: E402
    Column,
    EntityDecl,
    AUDIT_CREATED_AT,
    AUDIT_CREATED_BY,
    AUDIT_UPDATED_AT,
    AUDIT_UPDATED_BY,
    AUDIT_VERSION,
)

WM_SCHEMA = "fabric_spec_wm"
WM_ACTOR = "fixture-actor"
INT8_OID = 20

# ── fixture entity — the AUTHORING form: one decorated class, the write meta
#    derived. `codice` and `secret_note` carry no writeMode fact in authoring
#    either: write-modes are a SERVICE-plane concern (fixture_entity below) —
#    the write-path plane never had the fact in either language. ────────────
@entity("write_mode_items", schema=WM_SCHEMA, audit_trail=True)
class WriteModeItemEntity(Auditable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid")
    name: str = column(pg_type="varchar")
    codice: str | None = column(pg_type="varchar", write_mode="once")
    secret_note: str | None = column(write_mode="only")


WRITE_MODE_ITEM = write_meta_from_decl(WriteModeItemEntity.__entity_decl__)


def fixture_entity():
    return EntityDecl(
        entity_class="WriteModeItemEntity",
        table="write_mode_items",
        schema=WM_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("name", "varchar", length=255, nullable=False),
            Column("codice", "varchar", length=255, nullable=True, write_mode="once"),
            Column("secret_note", "text", nullable=True, write_mode="only"),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        ),
        domain_columns=(
            Column("name", "varchar", length=255, nullable=False),
            Column("codice", "varchar", length=255, nullable=True),
            Column("secret_note", "text", nullable=True),
        ),
    )


def fixture_meta():
    return {
        "entity": "write_mode_item",
        "translation_key": "write_mode_item",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "name",
        "columns": [
            {"key": "name", "label_key": "fixture.entities.write_mode_item.fields.name", "type": "text", "order": 10},
            {"key": "codice", "label_key": "fixture.entities.write_mode_item.fields.codice", "type": "text", "order": 20, "nullable": True},
        ],
        "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
    }


def connection_string() -> str:
    import os
    env = os.environ.get("DATABASE_URL")
    if env:
        return env
    env_path = Path(__file__).resolve().parents[4] / "primebrick-dal-v3" / ".env"
    m = re.search(r"DATABASE_URL\s*=\s*(\S+)", env_path.read_text(encoding="utf-8"))
    if not m:
        raise RuntimeError("DATABASE_URL missing — fixture env undocumented")
    return m.group(1).strip().strip('"').strip("'")


def connect():
    return psycopg.connect(connection_string(), autocommit=True)


def reset_schema(conn):
    conn.execute(f'DROP SCHEMA IF EXISTS "{WM_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{WM_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{WM_SCHEMA}".write_mode_items (
          id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid        uuid NOT NULL DEFAULT uuidv7(),
          name        varchar(255) NOT NULL,
          codice      varchar(255),
          secret_note text,
          created_at  timestamptz NOT NULL DEFAULT now(),
          created_by  text NOT NULL DEFAULT '',
          updated_at  timestamptz NOT NULL DEFAULT now(),
          updated_by  text NOT NULL DEFAULT '',
          version     integer NOT NULL DEFAULT 1
        )
        '''
    )
    conn.execute(f'CREATE UNIQUE INDEX write_mode_items_uuid_idx ON "{WM_SCHEMA}".write_mode_items (uuid)')
    conn.execute(
        f'''
        CREATE TABLE "{WM_SCHEMA}".write_mode_items_audit (
          uuid        uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
          entity_id   bigint NOT NULL,
          entity_uuid uuid NOT NULL,
          action      text NOT NULL,
          changed_at  timestamptz NOT NULL DEFAULT now(),
          changed_by  text NOT NULL DEFAULT '',
          version     integer NOT NULL DEFAULT 1,
          delta       jsonb,
          changed_by_name text
        )
        '''
    )


def js_iso(dt: datetime) -> str:
    from datetime import timezone
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    ms = dt.microsecond // 1000
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms:03d}Z"


def describe_result_value(col, value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if col is not None and col.pg_type in ("int8", "bigint") and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, bool):
        return value
    return value


def describe_raw_value(type_oid, value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if type_oid == INT8_OID and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    return value


def _stringify_uuids(node):
    import uuid as uuid_mod
    if isinstance(node, uuid_mod.UUID):
        return str(node)
    if isinstance(node, list):
        return [_stringify_uuids(x) for x in node]
    if isinstance(node, dict):
        return {k: _stringify_uuids(v) for k, v in node.items()}
    return node


def describe_plain(node):
    """Service-output projection — rows arrive as plain dicts; tagging by
    value shape (datetime/instant) mirroring the reference describeValue."""
    if isinstance(node, datetime):
        return {"k": "instant", "v": js_iso(node)}
    if isinstance(node, list):
        return [describe_plain(x) for x in node]
    if isinstance(node, dict):
        return {k: describe_plain(v) for k, v in node.items()}
    return node


# ── service-row projection — the reference describeValue tags by NATIVE type
#    (typeof x === "bigint"), which python cannot reproduce: python int is
#    arbitrary-precision and carries no int4/int8 split. The semantic rule the
#    reference encode(decode) path applies (column-pg-io.ts:201-209 — jsType
#    bigint codec OR the @AuditableField(VERSION) pin: int4 STORAGE, bigint TS
#    representation by doctrine, "the type annotation never lies at runtime")
#    is reproduced here by schema knowledge: a scalar int is enveloped when its
#    column is int8-storage OR carries the VERSION audit pin. `total` in the
#    list envelope is COUNT-backed — int8 by PG type and BigInt(total) by the
#    reference service contract — so it is enveloped structurally; page and
#    page_size are userland numbers in both languages, never enveloped. On the
#    real wire nothing of this is observable: ext-json emits bare number tokens
#    in both languages — the envelope exists only inside conformance outcome
#    projections, because JSON cannot hold a native JS bigint. ──────────────
def describe_svc_node(value, col):
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    bigint_semantic = col is not None and (
        col.pg_type in ("int8", "bigint") or col.audit == AUDIT_VERSION
    )
    if bigint_semantic and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, list):
        return [describe_svc_node(v, None) for v in value]
    if isinstance(value, dict):
        return {k: describe_svc_node(v, None) for k, v in value.items()}
    return value


def describe_svc_result(result, decl):
    cols = {c.name: c for c in decl.columns}
    if isinstance(result, dict) and "rows" in result and "total" in result:
        out = dict(result)
        out["rows"] = [
            {key: describe_svc_node(value, cols.get(key)) for key, value in row.items()}
            for row in result["rows"]
        ]
        total = result["total"]
        if isinstance(total, int) and not isinstance(total, bool):
            out["total"] = {"k": "bigint", "v": str(total)}
        return out
    return {key: describe_svc_node(value, cols.get(key)) for key, value in result.items()}


def project_result(result: dict) -> dict:
    out = {}
    for key, value in result.items():
        col = WRITE_MODE_ITEM.by_name(key)
        out[key] = describe_result_value(col, value)
    return out


def project_tables(conn) -> dict:
    cur = conn.execute(
        f'SELECT id, uuid, name, codice, secret_note, created_at, created_by, updated_at, updated_by, version'
        f' FROM "{WM_SCHEMA}".write_mode_items ORDER BY id'
    )
    items = []
    for row in cur.fetchall():
        rec = {}
        for i, desc in enumerate(cur.description):
            rec[desc[0]] = describe_raw_value(desc.type_code, row[i])
        items.append(rec)
    cur = conn.execute(
        f'SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta'
        f' FROM "{WM_SCHEMA}".write_mode_items_audit ORDER BY changed_at, entity_id, version'
    )
    audit = []
    for row in cur.fetchall():
        rec = {}
        for i, desc in enumerate(cur.description):
            v = row[i]
            if desc[0] == "delta" and v is not None:
                rec[desc[0]] = v
            else:
                rec[desc[0]] = describe_raw_value(desc.type_code, v)
        audit.append(rec)
    return {"write_mode_items": _stringify_uuids(items), "write_mode_items_audit": _stringify_uuids(audit)}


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


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", WM_SCHEMA))
        op = scenario["op"]
        kind = op["kind"]
        actor = op.get("actor") or WM_ACTOR
        try:
            if kind in ("add", "update"):
                payload = dict(op.get("payload") or {})
                if kind == "add":
                    result = execute_add(conn, WRITE_MODE_ITEM, payload, actor)
                else:
                    result = execute_update(conn, WRITE_MODE_ITEM, payload, actor)
                projected = project_result(_stringify_uuids(result))
            elif kind == "find-by-uuid":
                result = execute_find_by_uuid(conn, WRITE_MODE_ITEM, op["uuid"])
                projected = project_result(_stringify_uuids(result))
            elif kind in ("svc-list", "svc-get"):
                conn.execute(f'SET search_path TO "{WM_SCHEMA}"')
                service = make_entity_service(
                    conn,
                    entity=fixture_entity(),
                    meta=fixture_meta(),
                    actor=lambda: actor,
                )
                svc_decl = fixture_entity()
                if kind == "svc-list":
                    projected = describe_svc_result(_stringify_uuids(service.list({})), svc_decl)
                else:
                    projected = describe_svc_result(_stringify_uuids(service.get(op["uuid"])), svc_decl)
            else:
                raise RuntimeError(f"unknown op kind {kind}")
            return {
                "kind": "returned",
                "result": projected,
                "tables": project_tables(conn),
            }
        except Exception as exc:  # the outcome IS the exception — never hide it
            error_text, error_code = format_error(exc)
            return {
                "kind": "thrown",
                "error": error_text,
                "error_code": error_code,
                "tables": project_tables(conn),
            }
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{WM_SCHEMA}" CASCADE')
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
            if req.get("op") != "write-modes-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "write-modes-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
