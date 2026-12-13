"""
events-testee (python) — thin stdin/stdout adapter over the REAL python
entity-events write path (dal-py EntityService + sdk-py NATS emission port).
Per harness/testee-protocol.md events-run op: execute the declared scenario
against live PG+NATS, capture the events back FROM THE STREAM (unsealed with
the fixture key — stream-side truth, never port-side interception), report
the raw captured outcome — never mask, never judge.

The fixture scaffolding mirrors tools/events-fixture.ts contractually; the
implementation under test is imported from the sibling checkouts SOURCE —
never a copy. Zero-residue doctrine: the fixture subject space
`events.spec.>` is purged post-capture in every outcome branch.
"""

import asyncio
import json
import os
import re
import sys
import uuid as uuid_mod
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
for _rel, _probe in (
    ("primebrick-v3-dal-py", "primebrick_dal/executor.py"),
    ("primebrick-v3-sdk-py", "primebrick_sdk/nats_events.py"),
    ("primebrick-v3-core-py", "primebrick_core/ext_json.py"),
):
    _src = _ROOT / _rel / "src"
    if not (_src / _probe).exists():
        print(f"testee fatal: implementation source not found at {_src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(_src))

import psycopg  # noqa: E402

import nats  # noqa: E402
from nats.js.api import ConsumerConfig  # noqa: E402

from primebrick_core.ext_json import loads as ext_json_loads  # noqa: E402
from primebrick_core.fabric_crypto import open_envelope  # noqa: E402
from primebrick_dal.entity_events import EntityService  # noqa: E402
from primebrick_dal.executor import WriteColumn, WriteEntityMeta  # noqa: E402
from primebrick_sdk.nats_events import (  # noqa: E402
    ENTITY_EVENTS_STREAM,
    MessageKeyProvider,
    ensure_entity_events_stream,
    make_nats_entity_event_port,
)

WRITE_SCHEMA = "fabric_spec_write"
EVENTS_SERVICE_CODE = "spec"
# Driver divergence (documented): the TS fixture defaults to `localhost` —
# node connects dual-stack happily. On Windows python resolves localhost to
# ::1 first and nats.py does not fall back to IPv4, so the literal IPv4
# loopback is the honest equivalent — SAME broker, SAME port, same probe
# precedent (probes/nats_capability_probe.py).
EVENTS_NATS_URL = os.environ.get("NATS_URL", "nats://127.0.0.1:4222")
# fixture-fake key material — labeled fake by construction, never a real
# secret. SAME value as the TS fixture: the contract is cross-language.
FIXTURE_PART_B = "FIXTURE-FAKE-parteB-events-surface"

WRITE_ITEM = WriteEntityMeta(
    entity_class="WriteItemEntity",
    table="write_items",
    schema=WRITE_SCHEMA,
    columns=[
        WriteColumn("id", "bigint", role="id", key=True),
        WriteColumn("uuid", "uuid", role="uuid"),
        WriteColumn("name", "varchar", unique=True),
        WriteColumn("email", "text", unique=True),
        WriteColumn("description", "text"),
        WriteColumn("created_at", "timestamptz", role="created_at"),
        WriteColumn("created_by", "text", role="created_by"),
        WriteColumn("updated_at", "timestamptz", role="updated_at"),
        WriteColumn("updated_by", "text", role="updated_by"),
        WriteColumn("version", "bigint", role="version"),
        WriteColumn("deleted_at", "timestamptz", role="deleted_at"),
        WriteColumn("deleted_by", "text", role="deleted_by"),
    ],
    domain_order=["name", "email", "description"],
)


def connection_string() -> str:
    env = os.environ.get("DATABASE_URL")
    if env:
        return env
    env_path = _ROOT / "primebrick-dal-v3" / ".env"
    m = re.search(r"DATABASE_URL\s*=\s*(\S+)", env_path.read_text(encoding="utf-8"))
    if not m:
        raise RuntimeError("DATABASE_URL missing — fixture env undocumented")
    return m.group(1).strip().strip('"').strip("'")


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
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    ms = dt.microsecond // 1000
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms:03d}Z"


def describe_result_value(col, value):
    """Result-row projection — the entity-service row truth (contract:
    golden/events): the svc layer hydrates timestamptz as PLAIN ISO strings
    (never instant descriptors — that tagging belongs to driver-level table
    projections, a different surface); version stays meta-tagged bigint."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return js_iso(value)
    if col is not None and col.pg_type == "bigint" and isinstance(value, int) and not isinstance(value, bool):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, bool):
        return value
    return value


def project_result(result: dict) -> dict:
    return {k: describe_result_value(WRITE_ITEM.by_name(k), v) for k, v in result.items()}


def project_wire_value(value):
    """Wire-payload projection: everything inside the captured event TRAVELED
    the ext-json wire — every integer-valued number revives as bigint on the
    receiving side (the reference wire truth), so python ints carry the
    bigint descriptor here regardless of their origin column."""
    if isinstance(value, uuid_mod.UUID):
        return str(value)
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int):
        return {"k": "bigint", "v": str(value)}
    if isinstance(value, Decimal):
        return {"k": "decimal", "v": f"{value}d"}
    if isinstance(value, datetime):
        return js_iso(value)
    if isinstance(value, list):
        return [project_wire_value(x) for x in value]
    if isinstance(value, dict):
        return {k: project_wire_value(v) for k, v in value.items()}
    return value


def project_payload(node):
    """Payload-deep projection with the emitted_at normalization: client-clock
    volatile INDEPENDENT of server write stamps — ms collision is a coin flip
    that would destabilize positional ts numbering. No contractual correlation
    exists between the clocks (mirror of the TS fixture doctrine)."""
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k == "emitted_at" and isinstance(v, str):
                out[k] = "<emitted-at>"
            else:
                out[k] = project_payload(v)
        return out
    if isinstance(node, list):
        return [project_payload(x) for x in node]
    return project_wire_value(node)


async def _settle_events(js) -> None:
    """Poll stream message count until stable — never a fixed sleep."""
    last = -1
    stable = 0
    for _ in range(100):
        try:
            info = await js.stream_info(ENTITY_EVENTS_STREAM)
            n = info.state.messages
        except Exception:
            n = 0
        if n == last:
            stable += 1
            if stable >= 4:
                return
        else:
            stable = 0
            last = n
        await asyncio.sleep(0.05)
    raise RuntimeError("stream messages did not settle within 5s — fire-and-forget capture is non-deterministic")


async def _purge_fixture_events(js) -> None:
    """Purge the fixture subject space — zero-residue doctrine on the shared broker."""
    try:
        await js.purge_stream(ENTITY_EVENTS_STREAM, subject=f"events.{EVENTS_SERVICE_CODE}.>")
    except Exception:
        pass


async def _capture_fixture_events(js, provider) -> list:
    """Read back every message on the fixture subject space, unsealed."""
    filter_subject = f"events.{EVENTS_SERVICE_CODE}.>"
    consumer_name = f"spec-capture-{uuid_mod.uuid4().hex[:12]}"
    out = []
    psub = await js.pull_subscribe(
        filter_subject,
        durable=consumer_name,
        stream=ENTITY_EVENTS_STREAM,
        config=ConsumerConfig(ack_policy="none"),
    )
    try:
        while True:
            try:
                msgs = await psub.fetch(batch=20, timeout=1.5)
            except Exception:
                break
            if not msgs:
                break
            for msg in msgs:
                envelope = ext_json_loads(msg.data.decode("utf-8"))
                opened = open_envelope(envelope, lambda g: provider.key_for_generation(g))
                out.append({"subject": msg.subject, "payload": project_payload(opened.payload)})
            if len(msgs) < 20:
                break
    finally:
        try:
            await js.delete_consumer(ENTITY_EVENTS_STREAM, consumer_name)
        except Exception:
            pass
    out.sort(key=lambda e: e["subject"])
    return out


def _format_error(exc: Exception):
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


async def execute_scenario(scenario: dict) -> dict:
    conn = psycopg.connect(connection_string(), autocommit=True)
    nc = await nats.connect(EVENTS_NATS_URL)
    js = nc.jetstream()
    try:
        reset_schema(conn)
        for stmt in (scenario.get("arrange") or {}).get("sql", []):
            conn.execute(stmt.replace("__SCHEMA__", WRITE_SCHEMA))
        await _purge_fixture_events(js)

        async def fixture_reader():
            return {"generation": 1, "generations": {"1": FIXTURE_PART_B}}

        provider = MessageKeyProvider(fixture_reader)
        await provider.refresh()
        await ensure_entity_events_stream(js)

        op = scenario["op"]
        payload = dict(op["payload"])
        actor = op["actor"]
        port = None if op.get("withPort") is False else make_nats_entity_event_port(js, provider, EVENTS_SERVICE_CODE)
        svc = EntityService(conn, WRITE_ITEM, actor=actor, event_port=port, entity_api_name="write_item")

        try:
            if op["kind"] == "create":
                result = await svc.create(payload)
            elif op["kind"] == "update":
                result = await svc.update(str(payload["uuid"]), payload)
            elif op["kind"] == "delete":
                result = await svc.delete(str(payload["uuid"]), payload.get("version"))
            elif op["kind"] == "restore":
                result = await svc.restore(str(payload["uuid"]), payload.get("version"))
            else:
                raise RuntimeError(f"unknown op kind {op['kind']}")
            await _settle_events(js)
            events = await _capture_fixture_events(js, provider)
            await _purge_fixture_events(js)
            return {
                "kind": "returned",
                "result": project_result(_stringify_uuids(result)),
                "events": events,
            }
        except Exception as exc:  # the outcome IS the exception — never hide it
            error_text, error_code = _format_error(exc)
            try:
                await _settle_events(js)
            except Exception:
                pass
            try:
                events = await _capture_fixture_events(js, provider)
            except Exception:
                events = []
            await _purge_fixture_events(js)
            return {
                "kind": "thrown",
                "error": error_text,
                "error_code": error_code,
                "events": events,
            }
    finally:
        try:
            conn.execute(f'DROP SCHEMA IF EXISTS "{WRITE_SCHEMA}" CASCADE')
        except Exception:
            pass
        conn.close()
        await nc.close()


def _stringify_uuids(node):
    if isinstance(node, uuid_mod.UUID):
        return str(node)
    if isinstance(node, list):
        return [_stringify_uuids(x) for x in node]
    if isinstance(node, dict):
        return {k: _stringify_uuids(v) for k, v in node.items()}
    return node


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "events-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_scenario(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "events-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
