"""
entity-list-composition-testee (python) — thin stdin/stdout adapter over the
python entity-service composition layer under test (primebrick-v3-dal-py).
The fixture scaffolding (schema DDL, arrangement, projection) mirrors
tools/list-composition-fixture.ts contractually; the implementation under
test is the composition layer, imported from the sibling checkout SOURCE —
never a copy. Reports raw outcomes — never masks, never judges.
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

# The composition layer under test — the W1 surface. Absent module = the RED
# this wave exists to close: the import failure IS the conformance signal.
try:
    from primebrick_dal.entity_service import make_entity_service  # noqa: E402
except ImportError as exc:
    print(f"testee fatal: entity service composition layer missing — {exc}", file=sys.stderr)
    sys.exit(2)

import psycopg  # noqa: E402

LIST_SCHEMA = "fabric_spec_list"
LIST_ACTOR = "fixture-actor"


def read_connection_string() -> str:
    env_text = (Path(__file__).resolve().parents[4] / "primebrick-dal-v3" / ".env").read_text(encoding="utf-8")
    for line in env_text.splitlines():
        if line.startswith("DATABASE_URL"):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise RuntimeError("DATABASE_URL missing in primebrick-dal-v3/.env")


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


def describe_value(value):
    """Row/value projection mirroring the TS describeValue semantics:
    datetime → instant descriptor, int-valued count/version bigint tags are
    applied by the caller's column knowledge — here plain values pass."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    if isinstance(value, dict):
        return {k: describe_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [describe_value(x) for x in value]
    return value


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
        service = make_entity_service(
            conn,
            schema=LIST_SCHEMA,
            actor=lambda: LIST_ACTOR,
        )
        try:
            result = service.list(scenario["op"].get("query", {}))
            return {"kind": "returned", "result": describe_value(result)}
        except Exception as exc:
            error_text, error_code = format_error(exc)
            return {"kind": "thrown", "error": error_text, "error_code": error_code}
    finally:
        try:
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
