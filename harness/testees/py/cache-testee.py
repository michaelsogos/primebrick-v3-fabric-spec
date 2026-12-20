# cache-testee (python port) — cache-runtime surface, measured through the
# REAL python executor (primebrick_dal.executor) against live PG.
#
# Python has NO cache machinery at all — no @Cached fact, no withCache
# wrapper, no Redis port, no invalidation step. This testee never pretends
# otherwise: every read hits the database, no cache key ever materializes,
# no warn is ever emitted. The redis projection is empty BY CONSTRUCTION —
# there is no python code path that could write a cache key, so the empty
# projection IS the truthful measurement, not an omission. The
# failure/cache-down scenarios measure identically to the cache-alive ones:
# for python there is no cache that could be down. The measured red is the
# public frontier.
#
# Protocol: one JSON object per stdin line {"id","op","input"}, one JSON per
# stdout line {"id","ok","output"} — cache-run / cache-outcome.
import json
import re
import sys
from datetime import datetime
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

import psycopg  # noqa: E402

from primebrick_dal.executor import (  # noqa: E402
    WriteColumn,
    WriteEntityMeta,
    execute_add,
    execute_update,
)

CACHE_SCHEMA = "fabric_spec_cache_py"
CACHE_ACTOR = "fixture-actor"
INT8_OID = 20

# ── fixture entities — declaration-order mirror of the TS classes.
#    No @Cached fact exists here: python has nothing to declare — the
#    divergence IS the measurement. ────────────────────────────────────────
CACHE_ITEM = WriteEntityMeta(
    entity_class="CacheItemEntity",
    table="cache_items",
    schema=CACHE_SCHEMA,
    columns=[
        WriteColumn("id", "bigint", role="id", key=True),
        WriteColumn("uuid", "uuid", role="uuid"),
        WriteColumn("name", "varchar"),
        WriteColumn("big_val", "bigint"),
        WriteColumn("created_at", "timestamptz", role="created_at"),
        WriteColumn("created_by", "text", role="created_by"),
        WriteColumn("updated_at", "timestamptz", role="updated_at"),
        WriteColumn("updated_by", "text", role="updated_by"),
        WriteColumn("version", "bigint", role="version"),
    ],
    domain_order=["name", "big_val"],
)

PLAIN_ITEM = WriteEntityMeta(
    entity_class="PlainItemEntity",
    table="plain_items",
    schema=CACHE_SCHEMA,
    columns=[
        WriteColumn("id", "bigint", role="id", key=True),
        WriteColumn("uuid", "uuid", role="uuid"),
        WriteColumn("name", "varchar"),
        WriteColumn("created_at", "timestamptz", role="created_at"),
        WriteColumn("created_by", "text", role="created_by"),
        WriteColumn("updated_at", "timestamptz", role="updated_at"),
        WriteColumn("updated_by", "text", role="updated_by"),
        WriteColumn("version", "bigint", role="version"),
    ],
    domain_order=["name"],
)

AUDIT_COLS = (
    "created_at timestamptz DEFAULT now() NOT NULL, created_by text DEFAULT 'system' NOT NULL,"
    " updated_at timestamptz DEFAULT now() NOT NULL, updated_by text DEFAULT 'system' NOT NULL,"
    " version int4 DEFAULT 1 NOT NULL"
)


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
    conn.execute(f'DROP SCHEMA IF EXISTS "{CACHE_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{CACHE_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{CACHE_SCHEMA}".cache_items (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL DEFAULT uuidv7(),
          name varchar(255) NOT NULL,
          big_val bigint,
          {AUDIT_COLS}
        )
        '''
    )
    conn.execute(f'CREATE UNIQUE INDEX cache_items_uuid_idx ON "{CACHE_SCHEMA}".cache_items (uuid)')
    conn.execute(
        f'''
        CREATE TABLE "{CACHE_SCHEMA}".plain_items (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL DEFAULT uuidv7(),
          name varchar(255) NOT NULL,
          {AUDIT_COLS}
        )
        '''
    )
    conn.execute(f'CREATE UNIQUE INDEX plain_items_uuid_idx ON "{CACHE_SCHEMA}".plain_items (uuid)')
    for table in ("cache_items", "plain_items"):
        conn.execute(
            f'''
            CREATE TABLE "{CACHE_SCHEMA}".{table}_audit (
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


def _stringify_uuids(node):
    import uuid as uuid_mod
    if isinstance(node, uuid_mod.UUID):
        return str(node)
    if isinstance(node, list):
        return [_stringify_uuids(x) for x in node]
    if isinstance(node, dict):
        return {k: _stringify_uuids(v) for k, v in node.items()}
    return node


def describe_result_value(col, value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if col is not None and col.pg_type == "bigint" and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, bool):
        return value
    return value


def project_result(meta, result: dict) -> dict:
    out = {}
    for key, value in result.items():
        col = meta.by_name(key)
        out[key] = describe_result_value(col, value)
    return out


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
            conn.execute(stmt.replace("__SCHEMA__", CACHE_SCHEMA))
        ops_out = []
        for op in scenario.get("ops", []):
            for stmt in op.get("pre_sql") or []:
                conn.execute(stmt.replace("__SCHEMA__", CACHE_SCHEMA))
            kind = op["kind"]
            meta = PLAIN_ITEM if op.get("entity") == "plain" else CACHE_ITEM
            try:
                if kind == "findByUUID":
                    cur = conn.execute(
                        f'SELECT * FROM "{CACHE_SCHEMA}".{meta.table} WHERE uuid = %s',
                        (op.get("uuid") or "",),
                    )
                    cols = [d.name for d in cur.description]
                    row = cur.fetchone()
                    if row is None:
                        result = None
                    else:
                        raw = dict(zip(cols, row))
                        result = {}
                        for key, value in raw.items():
                            col = meta.by_name(key)
                            result[key] = describe_result_value(col, value)
                        result = _stringify_uuids(result)
                elif kind == "add":
                    payload = dict(op.get("payload") or {})
                    result = project_result(meta, _stringify_uuids(execute_add(conn, meta, payload, CACHE_ACTOR)))
                elif kind == "update":
                    payload = dict(op.get("payload") or {})
                    result = project_result(meta, _stringify_uuids(execute_update(conn, meta, payload, CACHE_ACTOR)))
                else:
                    raise RuntimeError(f"unknown op kind {kind}")
                ops_out.append({"kind": "returned", "result": result})
            except Exception as exc:  # the outcome IS the exception — never hide it
                error_text, error_code = format_error(exc)
                ops_out.append({"kind": "thrown", "error": error_text, "error_code": error_code})
                break
        last = ops_out[-1] if ops_out else {"kind": "returned"}
        # python has zero cache machinery: no code path can materialize a
        # cache key or a cache warn — the empty projections are the truthful
        # measurement, never an omission
        return {"kind": last["kind"], "ops": ops_out, "warns": [], "redis": {"keys": [], "entries": []}}
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{CACHE_SCHEMA}" CASCADE')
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
            if req["op"] != "cache-run":
                raise ValueError(f"unknown op {req['op']}")
            out = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "cache-outcome", "v": out}}
        except Exception as e:
            resp = {"id": req.get("id"), "ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(resp, default=str) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
