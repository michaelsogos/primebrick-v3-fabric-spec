"""
read-testee (python) — thin stdin/stdout adapter over the REAL python DAL
read-path execution engine (primebrick-v3-dal-py executor). Per
harness/testee-protocol.md read-run op: execute the declared scenario
against live PG, report the raw captured outcome — never mask, never judge
(positional volatile masking is runner-side).

The fixture scaffolding (schema DDL, arrangement, projection) mirrors
tools/read-fixture.ts contractually; the implementation under test is the
executor, imported from the sibling checkout SOURCE — never a copy.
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

from primebrick_dal.authoring import Auditable, Deletable, column, entity, key  # noqa: E402
from primebrick_dal.executor import (  # noqa: E402
    execute_exists,
    execute_find,
    execute_find_all,
    execute_find_by_id,
    execute_find_by_page,
    execute_find_by_uuid,
    write_meta_from_decl,
)

READ_SCHEMA = "fabric_spec_read"

# ── fixture entity — the AUTHORING form, mirror of the TS read fixture: the
# canonical shape PLUS typed columns (numeric decimal revive, boolean, jsonb
# pass-through, date ISO-string pin). The runtime-plane version bigint flavor
# is the derivation contractual pin (W-DX.4) — never re-declared here. ──────
@entity("read_items", schema=READ_SCHEMA, audit_trail=True)
class ReadItemEntity(Auditable, Deletable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid")
    name: str = column(pg_type="varchar")
    description: str | None = column()
    price: str | None = column(pg_type="numeric")
    active: bool | None = column()
    attrs: dict | None = column(pg_type="jsonb")
    day: str | None = column(pg_type="date")


READ_ITEM = write_meta_from_decl(ReadItemEntity.__entity_decl__)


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
    conn.execute(f'DROP SCHEMA IF EXISTS "{READ_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{READ_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{READ_SCHEMA}".read_items (
          id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid        uuid NOT NULL DEFAULT uuidv7(),
          name        varchar(255) NOT NULL,
          description text,
          price       numeric(12,2),
          active      boolean NOT NULL DEFAULT true,
          attrs       jsonb,
          day         date,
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
    conn.execute(f'CREATE UNIQUE INDEX read_items_uuid_idx ON "{READ_SCHEMA}".read_items (uuid)')


def js_iso(dt: datetime) -> str:
    from datetime import timezone
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    ms = dt.microsecond // 1000
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms:03d}Z"


def materialize(value):
    """Tagged descriptor → live value — the inverse of describe, for filter
    operands and lookup keys traveling inside scenario input."""
    if isinstance(value, dict):
        if value.get("k") == "bigint" and isinstance(value.get("v"), str):
            return int(value["v"])
        if value.get("k") == "decimal" and isinstance(value.get("v"), str):
            return value["v"].rstrip("d") if value["v"].endswith("d") else value["v"]
        return {k: materialize(v) for k, v in value.items()}
    if isinstance(value, list):
        return [materialize(x) for x in value]
    return value


def describe_result_value(col, value):
    """Result-row projection: tagging decided by ENTITY META — version is
    declared bigint and carries the tagged descriptor even though the DDL
    column is integer; numeric carries the decimal wire descriptor."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if col is not None and col.pg_type in ("int8", "bigint") and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    if isinstance(value, bool):
        return value
    return value


def project_value(value, col=None):
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, dict) and not (set(value.keys()) == {"k", "v"}):
        return {k: project_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [project_value(x) for x in value]
    return describe_result_value(col, value)


def project_row(row: dict) -> dict:
    out = {}
    for key, value in row.items():
        col = READ_ITEM.by_name(key)
        out[key] = project_value(value, col)
    return out


def project_result(result):
    if result is None:
        return None
    if isinstance(result, bool):
        return result
    if isinstance(result, list):
        return [project_row(r) for r in result]
    if isinstance(result, dict):
        if "entities" in result and "total_records" in result:
            return {
                "entities": [project_row(r) for r in result["entities"]],
                "total_records": {"k": "bigint", "v": str(result["total_records"])},
            }
        return project_row(result)
    return result


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", READ_SCHEMA))
        op = scenario["op"]
        kind = op["kind"]
        deleted = op.get("deletedRecords")
        throw = op.get("throwIfNotFound")
        if throw is None:
            throw = True
        filters = [
            {"field": f["field"], "op": f["op"], "value": materialize(f.get("value")),
             "operand": f.get("operand") or "AND"}
            for f in (op.get("filters") or [])
        ] or None
        sorting = op.get("sorting") or None
        try:
            if kind == "find-by-uuid":
                result = execute_find_by_uuid(conn, READ_ITEM, op["uuid"],
                                              throw_if_not_found=throw, deleted_records=deleted)
            elif kind == "find-by-id":
                result = execute_find_by_id(conn, READ_ITEM, materialize(op["id"]),
                                            throw_if_not_found=throw, deleted_records=deleted)
            elif kind == "find":
                result = execute_find(conn, READ_ITEM, filters=filters, sorting=sorting,
                                      throw_if_not_found=throw, deleted_records=deleted)
            elif kind == "find-all":
                result = execute_find_all(conn, READ_ITEM, filters=filters, sorting=sorting,
                                          deleted_records=deleted)
            elif kind == "find-by-page":
                result = execute_find_by_page(conn, READ_ITEM, op["page"], op["recordsPerPage"],
                                              filters=filters, sorting=sorting, deleted_records=deleted)
            elif kind == "exists":
                result = execute_exists(conn, READ_ITEM, filters=filters, deleted_records=deleted)
            else:
                raise RuntimeError(f"unknown op kind {kind}")
            return {"kind": "returned", "result": project_result(result)}
        except Exception as e:
            js_name = getattr(e, "js_name", type(e).__name__)
            code = getattr(e, "code", None)
            return {"kind": "thrown", "error": f"{js_name}: {e}", "error_code": code}
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{READ_SCHEMA}" CASCADE')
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
            if req.get("op") != "read-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "read-outcome", "v": outcome}}
        except Exception as e:
            resp = {"id": req.get("id"), "ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
