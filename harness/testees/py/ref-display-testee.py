"""
ref-display-testee (python) — thin stdin/stdout adapter over the REAL python
entity-service composition. Per harness/testee-protocol.md ref-display-run
op: execute the declared scenario against live PG, report the raw captured
outcome — never mask, never judge (positional volatile masking is
runner-side).

The fixture scaffolding (schema DDL, arrangement, table projection) mirrors
tools/ref-display-fixture.ts contractually; the implementation under test is
the python composition, imported from the sibling checkout SOURCE — never a
copy.

W-REFJOIN: the machinery landed — entity registry, display templates, @Ref
join composition. The testee mirrors the fixture contract exactly: targets
register first (composite template on customer, single-token on carrier),
the referrer after; the ghost target is never built anywhere, so its
degradation is structural. Projection rows carry the semantic bigint tagging
the write-testee established (version is doctrine-bigint at the service
boundary even at int4 storage; total is COUNT(*) int8 physics).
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

RD_SCHEMA = "fabric_spec_rd"
INT8_OID = 20

# ── fixture entities — declaration-order mirror of the TS classes. python
#    has no @Ref fact to declare: customer_uuid/carrier_uuid/ghost_uuid are
#    plain uuid columns here — the divergence IS the measurement. ──────────


def customer_entity():
    return EntityDecl(
        entity_class="RefCustomerEntity",
        table="ref_customers",
        schema=RD_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("ragione_sociale", "varchar", length=255, nullable=False),
            Column("codice", "varchar", length=50, nullable=True),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        ),
        domain_columns=(
            Column("ragione_sociale", "varchar", length=255, nullable=False),
            Column("codice", "varchar", length=50, nullable=True),
        ),
    )


def carrier_entity():
    return EntityDecl(
        entity_class="RefCarrierEntity",
        table="ref_carriers",
        schema=RD_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("label", "varchar", length=255, nullable=False),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        ),
        domain_columns=(
            Column("label", "varchar", length=255, nullable=False),
        ),
    )


def order_entity():
    return EntityDecl(
        entity_class="RefOrderEntity",
        table="ref_orders",
        schema=RD_SCHEMA,
        columns=(
            Column("id", "bigint", key=True, nullable=False, identity=True),
            Column("uuid", "text", unique=True, nullable=False),
            Column("note", "varchar", length=255, nullable=False),
            Column("customer_uuid", "uuid", nullable=True, ref_entity="ref_customer"),
            Column("carrier_uuid", "uuid", nullable=True, ref_entity="ref_carrier"),
            Column("ghost_uuid", "uuid", nullable=True, ref_entity="ref_ghost"),
            Column("created_at", "timestamptz", audit=AUDIT_CREATED_AT, nullable=False),
            Column("created_by", "text", audit=AUDIT_CREATED_BY, nullable=False),
            Column("updated_at", "timestamptz", audit=AUDIT_UPDATED_AT, nullable=False),
            Column("updated_by", "text", audit=AUDIT_UPDATED_BY, nullable=False),
            Column("version", "int4", audit=AUDIT_VERSION, nullable=False),
        ),
        domain_columns=(
            Column("note", "varchar", length=255, nullable=False),
            Column("customer_uuid", "uuid", nullable=True, ref_entity="ref_customer"),
            Column("carrier_uuid", "uuid", nullable=True, ref_entity="ref_carrier"),
            Column("ghost_uuid", "uuid", nullable=True, ref_entity="ref_ghost"),
        ),
    )


def order_meta():
    return {
        "entity": "ref_order",
        "translation_key": "ref_order",
        "entities_ns": "fixture",
        "uid": "uuid",
        "display_field": "note",
        "columns": [
            {"key": "note", "label_key": "fixture.entities.ref_order.fields.note", "type": "text", "order": 10},
            {"key": "customer_uuid", "label_key": "fixture.entities.ref_order.fields.customer_uuid", "type": "ref", "order": 20, "nullable": True},
            {"key": "carrier_uuid", "label_key": "fixture.entities.ref_order.fields.carrier_uuid", "type": "ref", "order": 30, "nullable": True},
        ],
        "table": {"default_view": "table", "default_sort": {"key": "note", "dir": "asc"}, "default_page_size": 25, "page_size_options": [25]},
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
    conn.execute(f'DROP SCHEMA IF EXISTS "{RD_SCHEMA}" CASCADE')
    conn.execute(f'CREATE SCHEMA "{RD_SCHEMA}"')
    audit_cols = """created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '',
      version integer NOT NULL DEFAULT 1"""
    conn.execute(
        f'''CREATE TABLE "{RD_SCHEMA}".ref_customers (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL, ragione_sociale varchar(255) NOT NULL, codice varchar(50), {audit_cols})'''
    )
    conn.execute(f'CREATE UNIQUE INDEX ref_customers_uuid_idx ON "{RD_SCHEMA}".ref_customers (uuid)')
    conn.execute(
        f'''CREATE TABLE "{RD_SCHEMA}".ref_carriers (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL, label varchar(255) NOT NULL, {audit_cols})'''
    )
    conn.execute(f'CREATE UNIQUE INDEX ref_carriers_uuid_idx ON "{RD_SCHEMA}".ref_carriers (uuid)')
    conn.execute(
        f'''CREATE TABLE "{RD_SCHEMA}".ref_orders (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          uuid uuid NOT NULL, note varchar(255) NOT NULL,
          customer_uuid uuid, carrier_uuid uuid, ghost_uuid uuid, {audit_cols})'''
    )
    conn.execute(f'CREATE UNIQUE INDEX ref_orders_uuid_idx ON "{RD_SCHEMA}".ref_orders (uuid)')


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


def describe_plain(node, _key=None):
    if isinstance(node, datetime):
        return {"k": "instant", "v": js_iso(node)}
    if isinstance(node, list):
        return [describe_plain(x) for x in node]
    if isinstance(node, dict):
        return {k: describe_plain(v, k) for k, v in node.items()}
    # semantic bigint tagging (service-boundary doctrine, the write-testee
    # precedent): `version` is bigint-represented at the reference service
    # edge even at int4 storage (the type annotation never lies at runtime);
    # `total` is COUNT(*) — int8 physics by construction.
    if isinstance(node, int) and not isinstance(node, bool) and _key in ("version", "total"):
        return {"k": "bigint", "v": str(node)}
    return node


def project_tables(conn) -> dict:
    out = {}
    for table in ("ref_customers", "ref_carriers", "ref_orders"):
        cur = conn.execute(f'SELECT * FROM "{RD_SCHEMA}".{table} ORDER BY id')
        rows = []
        for row in cur.fetchall():
            rec = {}
            for i, desc in enumerate(cur.description):
                rec[desc[0]] = describe_raw_value(desc.type_code, row[i])
            rows.append(rec)
        out[table] = _stringify_uuids(rows)
    return out


def execute_scenario(scenario: dict) -> dict:
    conn = connect()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", RD_SCHEMA))
        op = scenario["op"]
        try:
            conn.execute(f'SET search_path TO "{RD_SCHEMA}"')
            # registration order mirrors the reference fixture exactly:
            # targets first (composite template on customer, single-token on
            # carrier), the referrer after — the ghost target never builds
            # anywhere, so its degradation is structural.
            make_entity_service(
                conn,
                entity=customer_entity(),
                meta={
                    "entity": "ref_customer", "translation_key": "ref_customer", "entities_ns": "fixture",
                    "uid": "uuid", "display_field": "ragione_sociale", "columns": [],
                    "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
                },
                actor=lambda: "fixture-actor",
                display="${ragione_sociale} (${codice})",
            )
            make_entity_service(
                conn,
                entity=carrier_entity(),
                meta={
                    "entity": "ref_carrier", "translation_key": "ref_carrier", "entities_ns": "fixture",
                    "uid": "uuid", "display_field": "label", "columns": [],
                    "table": {"default_view": "table", "default_sort": {"key": "updated_at", "dir": "desc"}, "default_page_size": 25, "page_size_options": [25]},
                },
                actor=lambda: "fixture-actor",
                display="${label}",
            )
            service = make_entity_service(
                conn,
                entity=order_entity(),
                meta=order_meta(),
                actor=lambda: "fixture-actor",
            )
            if op["kind"] == "svc-list":
                projected = describe_plain(_stringify_uuids(service.list({"sort_key": "note", "sort_dir": "asc"})))
            else:
                projected = describe_plain(_stringify_uuids(service.get(op["uuid"])))
            return {
                "kind": "returned",
                "result": projected,
                "tables": project_tables(conn),
            }
        except Exception as exc:  # the outcome IS the exception — never hide it
            sqlstate = getattr(exc, "sqlstate", None)
            if sqlstate is not None:
                diag = getattr(exc, "diag", None)
                primary = getattr(diag, "message_primary", None) if diag else None
                message = primary or str(exc).splitlines()[0]
                error_text, error_code = f"error: {message}", sqlstate
            else:
                js_name = getattr(exc, "js_name", None) or getattr(type(exc), "js_name", None)
                code = getattr(exc, "code", None) or getattr(type(exc), "code", None)
                error_text = f"{js_name}: {exc}" if js_name else f"{type(exc).__name__}: {exc}"
                error_code = code
            return {
                "kind": "thrown",
                "error": error_text,
                "error_code": error_code,
                "tables": project_tables(conn),
            }
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{RD_SCHEMA}" CASCADE')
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
            if req.get("op") != "ref-display-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "ref-display-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
