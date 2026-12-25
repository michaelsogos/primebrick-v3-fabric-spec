"""
sequence-testee (python) — thin stdin/stdout adapter over the REAL python
DAL executor. Per harness/testee-protocol.md sequence-run op: execute the
declared scenario against live PG, report the raw captured outcome — never
mask, never judge (positional volatile masking is runner-side).

The fixture scaffolding (schema DDL, arrangement, table projection) mirrors
tools/sequence-fixture.ts contractually; the implementation under test is
the python executor, imported from the sibling checkout SOURCE — never a
copy.

W-SEQNOW.1: the python sequence runtime exists — seq facts propagate to
the write meta, the catalog materializes deterministically, the counter
claim is the byte-exact atomic INSERT..ON CONFLICT, directives parse
through the canonical core engine. This testee measures the REAL port.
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
    write_meta_from_decl,
)

SEQ_SCHEMA = "fabric_spec_seq"
SEQ_ACTOR = "fixture-actor"
INT8_OID = 20

# ── fixture entity — the AUTHORING form, declaration-order mirror of the TS
#    SeqOrderEntity (tools/sequence-fixture.ts): @SequenceField({pattern:
#    "ORD-{seq:5}", step: 1n, start: 1n, tz: "UTC"}) — byte-exact contract. ──
@entity("seq_orders", schema=SEQ_SCHEMA, audit_trail=True)
class SeqOrderEntity(Auditable):
    id: int = key(pg_type="bigint")
    uuid: UUID = column(pg_type="uuid")
    note: str | None = column(pg_type="varchar")
    required_col: str = column(pg_type="varchar")
    numero: str | None = column(pg_type="varchar", sequence={
        "pattern": "ORD-{seq:5}", "step": 1, "start": 1, "tz": "UTC",
    })


SEQ_ORDER = write_meta_from_decl(SeqOrderEntity.__entity_decl__)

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
    conn.execute(f'DROP SCHEMA IF EXISTS "{SEQ_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{SEQ_SCHEMA}"')
    conn.execute(
        f'''
        CREATE TABLE "{SEQ_SCHEMA}".sequences (
          {AUDIT_COLS}, deleted_at timestamptz, deleted_by text,
          uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
          name varchar(100) NOT NULL, pattern text NOT NULL,
          step int8 DEFAULT 1 NOT NULL, start int8 DEFAULT 1 NOT NULL,
          tz varchar(100) DEFAULT 'UTC' NOT NULL,
          description_key varchar(200), sez varchar(200), sez2 varchar(200), sez3 varchar(200),
          binding_key varchar(130), revive_every varchar(30), revive_grace varchar(30), revive_slot varchar(10),
          expire_at timestamptz, switch_at timestamptz, default_from timestamptz,
          revived_from uuid, revived_at timestamptz, revived_by varchar(100)
        )
        '''
    )
    conn.execute(
        f'''
        CREATE TABLE "{SEQ_SCHEMA}".sequences_audit (
          uuid uuid NOT NULL DEFAULT uuidv7(), entity_uuid uuid NOT NULL, action text NOT NULL,
          changed_at timestamptz NOT NULL, changed_by text NOT NULL DEFAULT 'system',
          version integer NOT NULL, delta jsonb NOT NULL, PRIMARY KEY (uuid, changed_at)
        )
        '''
    )
    conn.execute(
        f'''
        CREATE TABLE "{SEQ_SCHEMA}".sequence_counters (
          {AUDIT_COLS},
          uuid uuid DEFAULT uuidv7() NOT NULL PRIMARY KEY,
          sequence_uuid uuid NOT NULL, period_key varchar(64) DEFAULT '' NOT NULL,
          partition_key varchar(255) DEFAULT '' NOT NULL, counter int8 NOT NULL,
          last_alloc_at timestamptz, last_alloc_by varchar(100), last_alloc_count int8
        )
        '''
    )
    conn.execute(
        f'CREATE UNIQUE INDEX sequence_counters_identity ON "{SEQ_SCHEMA}".sequence_counters'
        ' (sequence_uuid, period_key, partition_key)'
    )
    conn.execute(
        f'''
        CREATE TABLE "{SEQ_SCHEMA}".seq_orders (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL DEFAULT uuidv7(),
          note varchar(255) NOT NULL,
          required_col varchar(255) NOT NULL,
          numero varchar(50),
          {AUDIT_COLS}
        )
        '''
    )
    conn.execute(f'CREATE UNIQUE INDEX seq_orders_uuid_idx ON "{SEQ_SCHEMA}".seq_orders (uuid)')
    conn.execute(
        f'''
        CREATE TABLE "{SEQ_SCHEMA}".seq_orders_audit (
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


def project_result(result: dict) -> dict:
    out = {}
    for key, value in result.items():
        col = SEQ_ORDER.by_name(key)
        out[key] = describe_result_value(col, value)
    return out


def project_tables(conn) -> dict:
    def rows_of(sql):
        cur = conn.execute(sql)
        rows = []
        for row in cur.fetchall():
            rec = {}
            for i, desc in enumerate(cur.description):
                rec[desc[0]] = describe_raw_value(desc.type_code, row[i])
            rows.append(rec)
        return rows

    orders = rows_of(
        f'SELECT id, uuid, note, required_col, numero, created_at, created_by, updated_at, updated_by, version'
        f' FROM "{SEQ_SCHEMA}".seq_orders ORDER BY id'
    )
    sequences = rows_of(
        f'SELECT uuid, name, pattern, step, start, tz, binding_key, created_at, created_by, version'
        f' FROM "{SEQ_SCHEMA}".sequences ORDER BY created_at, name'
    )
    counters = rows_of(
        f'SELECT sequence_uuid, period_key, partition_key, counter, last_alloc_count, version'
        f' FROM "{SEQ_SCHEMA}".sequence_counters ORDER BY sequence_uuid, period_key, partition_key'
    )
    return {
        "seq_orders": _stringify_uuids(orders),
        "sequences": _stringify_uuids(sequences),
        "sequence_counters": _stringify_uuids(counters),
    }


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


def _seq_numero_uuid():
    """The deterministic catalog uuid of the column's default binding —
    directives name it without a lookup roundtrip (mirror of the TS
    fixture's SEQ_NUMERO_UUID)."""
    from primebrick_dal.meta_derivation import sequence_bound_uuid

    return sequence_bound_uuid("seq_orders.numero")


SEQ_NUMERO_UUID = _seq_numero_uuid()


def revive_payload(payload):
    """Mirror of the TS fixture revivePayload: step/start travel as decimal
    strings on the wire (JSON carries no bigint) and revive to int; the
    symbolic catalog uuid placeholder resolves to the deterministic binding
    uuid — fixture-owned wire representation, identical in every port."""
    import re as _re

    def revive(node, key=None):
        if isinstance(node, str):
            if node == "__SEQNUM_UUID__":
                return SEQ_NUMERO_UUID
            if key in ("step", "start") and _re.fullmatch(r"-?\d+", node):
                return int(node)
            return node
        if isinstance(node, list):
            return [revive(x) for x in node]
        if isinstance(node, dict):
            return {k: revive(v, key=k) for k, v in node.items()}
        return node

    return revive(dict(payload))


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(
                stmt.replace("__SCHEMA__", SEQ_SCHEMA)
                    .replace("__SEQNUM_UUID__", SEQ_NUMERO_UUID)
            )
        ops_out = []
        for op in scenario.get("ops", []):
            kind = op["kind"]
            actor = SEQ_ACTOR
            try:
                payload = revive_payload(op.get("payload") or {})
                if kind == "add":
                    result = execute_add(conn, SEQ_ORDER, payload, actor)
                elif kind == "update":
                    result = execute_update(conn, SEQ_ORDER, payload, actor)
                else:
                    raise RuntimeError(f"unknown op kind {kind}")
                ops_out.append({"kind": "returned", "result": project_result(_stringify_uuids(result))})
            except Exception as exc:  # the outcome IS the exception — never hide it
                error_text, error_code = format_error(exc)
                ops_out.append({"kind": "thrown", "error": error_text, "error_code": error_code})
                break  # the throw ends the scenario — its shape IS the outcome
        last = ops_out[-1] if ops_out else {"kind": "returned"}
        return {"kind": last["kind"], "ops": ops_out, "tables": project_tables(conn)}
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{SEQ_SCHEMA}" CASCADE')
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
            if req.get("op") != "sequence-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "sequence-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
