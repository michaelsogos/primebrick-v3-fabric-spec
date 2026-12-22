"""
write-testee (python) — thin stdin/stdout adapter over the REAL python DAL
write-path execution engine (primebrick-v3-dal-py executor). Per
harness/testee-protocol.md write-run op: execute the declared scenario
against live PG, report the raw captured outcome — never mask, never judge
(positional volatile masking is runner-side).

The fixture scaffolding (schema DDL, arrangement, table projection) mirrors
tools/write-fixture.ts contractually; the implementation under test is the
executor, imported from the sibling checkout SOURCE — never a copy.
"""

import json
import os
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

from primebrick_dal.authoring import Auditable, Deletable, column, entity, key  # noqa: E402
from primebrick_dal.executor import (  # noqa: E402
    execute_add,
    execute_delete,
    execute_restore,
    execute_update,
    write_meta_from_decl,
)

WRITE_SCHEMA = "fabric_spec_write"
INT8_OID = 20

# ── fixture entity — the AUTHORING form: one decorated class, the write meta
#    derived. This is the brick-developer experience the DX repair ratified —
#    never a hand-written inventory. ─────────────────────────────────────────
@entity("write_items", schema=WRITE_SCHEMA, audit_trail=True)
class WriteItemEntity(Auditable, Deletable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid")
    name: str = column(pg_type="varchar", unique=True)
    email: str | None = column(unique=True)
    description: str | None = column()


WRITE_ITEM = write_meta_from_decl(WriteItemEntity.__entity_decl__)


def connection_string() -> str:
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
    conn.execute(f'DROP SCHEMA IF EXISTS "{WRITE_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{WRITE_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{WRITE_SCHEMA}".write_items (
          id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid        uuid NOT NULL DEFAULT uuidv7(),
          name        varchar(255) NOT NULL,
          email       text,
          description text,
          created_at  timestamptz NOT NULL DEFAULT now(),
          created_by  text NOT NULL DEFAULT '',
          updated_at  timestamptz NOT NULL DEFAULT now(),
          updated_by  text NOT NULL DEFAULT '',
          version     integer NOT NULL DEFAULT 1,
          deleted_at  timestamptz,
          deleted_by  text
        )
        '''
    )
    conn.execute(f'CREATE UNIQUE INDEX write_items_uuid_idx ON "{WRITE_SCHEMA}".write_items (uuid)')
    conn.execute(f'CREATE UNIQUE INDEX write_items_email_idx ON "{WRITE_SCHEMA}".write_items (email)')
    conn.execute(
        f'''
        CREATE TABLE "{WRITE_SCHEMA}".write_items_audit (
          uuid        uuid NOT NULL DEFAULT uuidv7() PRIMARY KEY,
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
    """Result-row projection: tagging decided by ENTITY META — version is
    declared bigint and carries the tagged descriptor even though the DDL
    column is integer."""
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
    """Table-row projection: tagging decided by DRIVER OID — int8 carries the
    bigint descriptor, int4 stays a plain number, exactly like the reference
    parser split."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if type_oid == INT8_OID and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    return value


def project_result(result: dict) -> dict:
    out = {}
    for key, value in result.items():
        col = WRITE_ITEM.by_name(key)
        out[key] = describe_result_value(col, value)
    return out


def project_tables(conn) -> dict:
    cur = conn.execute(
        f'SELECT id, uuid, name, email, description, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by'
        f' FROM "{WRITE_SCHEMA}".write_items ORDER BY id'
    )
    items = []
    for row in cur.fetchall():
        rec = {}
        for i, desc in enumerate(cur.description):
            rec[desc[0]] = describe_raw_value(desc.type_code, row[i])
        items.append(rec)
    cur = conn.execute(
        f'SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta'
        f' FROM "{WRITE_SCHEMA}".write_items_audit ORDER BY changed_at, entity_id, version'
    )
    audit = []
    for row in cur.fetchall():
        rec = {}
        for i, desc in enumerate(cur.description):
            v = row[i]
            if desc[0] == "delta" and v is not None:
                rec[desc[0]] = v  # jsonb arrives pre-parsed; values are plain json
            else:
                rec[desc[0]] = describe_raw_value(desc.type_code, v)
        audit.append(rec)
    # uuid values are uuid.UUID objects in psycopg — stringify everywhere
    return {"write_items": _stringify_uuids(items), "write_items_audit": _stringify_uuids(audit)}


def _stringify_uuids(node):
    import uuid as uuid_mod
    if isinstance(node, uuid_mod.UUID):
        return str(node)
    if isinstance(node, list):
        return [_stringify_uuids(x) for x in node]
    if isinstance(node, dict):
        return {k: _stringify_uuids(v) for k, v in node.items()}
    return node


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", WRITE_SCHEMA))
        op = scenario["op"]
        payload = dict(op["payload"])
        actor = op["actor"]
        try:
            if op["kind"] == "add":
                result = execute_add(conn, WRITE_ITEM, payload, actor)
            elif op["kind"] == "update":
                result = execute_update(conn, WRITE_ITEM, payload, actor)
            elif op["kind"] == "delete":
                result = execute_delete(conn, WRITE_ITEM, payload, actor)
            elif op["kind"] == "restore":
                result = execute_restore(conn, WRITE_ITEM, payload, actor)
            else:
                raise RuntimeError(f"unknown op kind {op['kind']}")
            return {
                "kind": "returned",
                "result": project_result(_stringify_uuids(result)),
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
            conn.execute(f'DROP SCHEMA IF EXISTS "{WRITE_SCHEMA}" CASCADE')
        except Exception:
            pass
        conn.close()


def format_error(exc: Exception):
    """Reference error vocabulary: PG-originated errors carry the bare server
    message with lowercase `error:` prefix and the sqlstate as code; typed
    client errors carry their class name and contractual code."""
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


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "write-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "write-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
