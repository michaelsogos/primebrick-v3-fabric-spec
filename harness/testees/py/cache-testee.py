"""cache-runtime testee (python) — the REAL measurement seat: scenario
execution against live PG + live Redis through the genuine cache plane
(primebrick_sdk.cache.with_cache around a primebrick_dal Repository), never
a reimplementation. Mirror of harness/testees/ts/cache-testee.ts and
tools/cache-fixture.ts — same scenario vocabulary, same outcome shapes,
same byte-projection rules.

Projection discipline (column-aware, byte-calibrated on the frozen oracle):
the reference pg driver carries int8 values as decimal strings and the
reference hydration converts ONLY the audit version column to a true bigint
— the oracle froze exactly that: `version` projects as the tagged bigint
descriptor on every path, `id`/`big_val` project as plain decimal strings.
python rows carry native wide ints (the correct pythonic type); the
projection adapts the REPRESENTATION, never the value — every digit is
verified byte-exact. Cache-hit datetime strings and the plain-number
`version` inside stored entries are likewise verbatim oracle shapes.
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID

_IMPL_CANDIDATES = [
    Path(__file__).resolve().parents[4] / "_lanes" / "py",
    Path(__file__).resolve().parents[4],
]
for base in _IMPL_CANDIDATES:
    for pkg, rel in (
        ("primebrick_dal", "primebrick-v3-dal-py/src"),
        ("primebrick_sdk", "primebrick-v3-sdk-py/src"),
        ("primebrick_core", "primebrick-v3-core-py/src"),
    ):
        p = base / rel
        if (p / pkg).is_dir() and str(p) not in sys.path:
            sys.path.insert(0, str(p))

import psycopg  # noqa: E402
import redis as redis_lib  # noqa: E402

from primebrick_dal.authoring import Auditable, column, entity, key  # noqa: E402
from primebrick_dal.executor import write_meta_from_decl  # noqa: E402
from primebrick_dal.repository import Repository  # noqa: E402
from primebrick_sdk.cache import RedisCachePort, cached, with_cache  # noqa: E402

CACHE_SCHEMA = "fabric_spec_cache"
CACHE_ACTOR = "fixture-actor"
CACHE_REDIS_URL = "redis://127.0.0.1:6379/9"
DEAD_REDIS_URL = "redis://127.0.0.1:6399/9"

# ── fixture entities — byte-mirror of tools/cache-fixture.ts: @Cached(300s)
#    on cache_items, plain_items the non-cached control, auditable fields
#    without audit trail. The cache fact is a CLASS-level sdk concern, never
#    an entity declaration — exactly like the reference. ────────────────────
@cached(300_000)
@entity("cache_items", schema=CACHE_SCHEMA)
class CacheItemEntity(Auditable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid", unique=True)
    name: str = column(pg_type="varchar", length=255, nullable=False)
    big_val: int | None = column(pg_type="bigint", nullable=True)


@entity("plain_items", schema=CACHE_SCHEMA)
class PlainItemEntity(Auditable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid", unique=True)
    name: str = column(pg_type="varchar", length=255, nullable=False)


METAS = {
    "cache_items": write_meta_from_decl(CacheItemEntity.__entity_decl__),
    "plain_items": write_meta_from_decl(PlainItemEntity.__entity_decl__),
}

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


def js_iso(dt: datetime) -> str:
    from datetime import timezone

    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    ms = dt.microsecond // 1000
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms:03d}Z"


def _col_of(meta, name):
    return next((c for c in meta.columns if c.name == name), None)


def project_value(meta, name, value):
    """Column-aware byte projection — see module docstring: version is the
    tagged bigint descriptor on every path (the reference hydrates it as a
    true bigint); other int8 columns adapt the python wide int to the
    reference driver's decimal-string shape. Timestamps tag as instants
    only when they arrive as datetime objects (the DB path); cache-hit ISO
    strings pass through plain — the degradation IS the contract."""
    col = _col_of(meta, name)
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        if col is not None and col.name == "version":
            return {"k": "bigint", "v": str(value)}
        if col is not None and col.pg_type in ("int8", "bigint"):
            return str(value)
        return value
    if isinstance(value, datetime):
        return {"k": "instant", "v": js_iso(value)}
    if isinstance(value, UUID):
        return str(value)
    return value


def project_row(meta, row):
    if row is None:
        return None
    if not isinstance(row, dict):
        return row
    return {k: project_value(meta, k, v) for k, v in row.items()}


def project_redis(redis_client):
    """Mirror of cache-fixture.ts projectRedis: sorted dal:* keys, entries an
    ARRAY aligned with them, data parsed and projected through the same
    column-aware rule — inside stored entries `version` stays a plain
    number (the oracle froze the plain-JSON parse), int8 strings adapt."""
    keys = sorted(k.decode() if isinstance(k, bytes) else k for k in redis_client.keys("dal:*"))
    entries = []
    for k in keys:
        raw = redis_client.get(k)
        if raw is None:
            entries.append({"key": k, "entry": None})
            continue
        table = k.split(":")[1]
        meta = METAS.get(table)
        try:
            parsed = json.loads(raw)
            data = parsed.get("data")
            if isinstance(data, dict) and meta is not None:
                projected = {}
                for dk, dv in data.items():
                    col = _col_of(meta, dk)
                    if (
                        not isinstance(dv, bool)
                        and isinstance(dv, int)
                        and col is not None
                        and col.name != "version"
                        and col.pg_type in ("int8", "bigint")
                    ):
                        projected[dk] = str(dv)
                    else:
                        projected[dk] = dv
                data = projected
            entry = {"data": data if data is not None else None}
            if "etag" in parsed:
                entry["etag"] = "<etag>"
            entries.append({"key": k, "entry": entry})
        except Exception:
            entries.append({"key": k, "entry": {"raw": raw.decode() if isinstance(raw, bytes) else raw}})
    return {"keys": keys, "entries": entries}


def format_error(exc: BaseException):
    """Mirror of the write-testee: sqlstate-carrying pg errors project as
    `error: {message_primary}` with error_code — everything else as
    `{TypeName}: {message}` with no code."""
    sqlstate = getattr(exc, "sqlstate", None)
    if sqlstate:
        diag = getattr(exc, "diag", None)
        primary = getattr(diag, "message_primary", None) or str(exc).splitlines()[0]
        return f"error: {primary}", sqlstate
    return f"{type(exc).__name__}: {exc}", None


class WarnLogger:
    def __init__(self):
        self.warns: list[str] = []

    def warn(self, message: str) -> None:
        self.warns.append(message)


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        redis_client = redis_lib.Redis.from_url(CACHE_REDIS_URL)
        redis_client.flushdb()
        try:
            for stmt in scenario.get("arrange", {}).get("sql", []):
                conn.execute(stmt.replace("__SCHEMA__", CACHE_SCHEMA))

            repo = Repository(conn)
            logger = WarnLogger()
            if scenario.get("cache_dead"):
                # a client to a dead port, never connected — every command
                # raises ConnectionError on first use, mirroring the
                # reference's closed-client failure mode
                dead = redis_lib.Redis.from_url(DEAD_REDIS_URL)
                port = RedisCachePort(dead)
            else:
                port = RedisCachePort(redis_client)
            cached_repo = with_cache(repo, port, logger)

            ops_out = []
            for op in scenario.get("ops", []):
                for stmt in op.get("pre_sql", []):
                    conn.execute(stmt.replace("__SCHEMA__", CACHE_SCHEMA))
                cls = PlainItemEntity if op.get("entity") == "plain" else CacheItemEntity
                meta = METAS[cls.__entity_decl__.table]
                try:
                    if op["kind"] == "findByUUID":
                        result = cached_repo.find_by_uuid(cls, op.get("uuid", ""))
                    elif op["kind"] == "add":
                        result = cached_repo.add(cls, dict(op["payload"]), actor=CACHE_ACTOR)
                    elif op["kind"] == "update":
                        result = cached_repo.update(cls, dict(op["payload"]), actor=CACHE_ACTOR)
                    else:
                        raise ValueError(f"unknown op kind: {op['kind']}")
                    ops_out.append({"kind": "returned", "result": project_row(meta, result)})
                except Exception as exc:
                    error, error_code = format_error(exc)
                    thrown = {"kind": "thrown", "error": error}
                    if error_code:
                        thrown["error_code"] = error_code
                    ops_out.append(thrown)
                    break  # fixture contract: the scenario stops at the first throw

            # outcome contract (cache-fixture.ts:22): kind is the LAST op
            # disposition — "thrown" when the scenario broke on a throw,
            # "returned" otherwise — never a constant
            last_kind = ops_out[-1]["kind"] if ops_out else "returned"
            return {
                "kind": last_kind,
                "ops": ops_out,
                "warns": logger.warns,
                "redis": project_redis(redis_client),
            }
        finally:
            try:
                redis_client.flushdb()
            except Exception:
                pass
            redis_client.close()
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{CACHE_SCHEMA}" CASCADE')
        except Exception:
            pass
        conn.close()


def main():
    lines = sys.stdin.read().splitlines()
    responses = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") == "cache-run":
                output = execute_scenario(req["input"])
                responses.append({"id": req["id"], "ok": True, "output": {"k": "cache-outcome", "v": output}})
            else:
                responses.append({"id": req["id"], "ok": False, "error": f"unknown op: {req.get('op')}"})
        except Exception as exc:
            responses.append({"id": req["id"], "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    for r in responses:
        sys.stdout.write(json.dumps(r) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
