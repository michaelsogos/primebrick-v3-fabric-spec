"""entity-export-engine-testee (python) — thin stdin/stdout adapter over the
REAL python make_entity_router export route, specular to the reference
fixture. Never masks, never judges."""

import asyncio
from types import SimpleNamespace
import http.client
import json
import os
import sys
from datetime import datetime
from io import BytesIO
from pathlib import Path

for stream in (sys.stdout, sys.stdin, sys.stderr):
    if stream.encoding and stream.encoding.lower() != "utf-8":
        stream.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = _ROOT / "primebrick-v3-core-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk/entity_router.py"), (_CORE_SRC, "primebrick_core/ext_json.py")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

from openpyxl import load_workbook  # noqa: E402
from primebrick_sdk.auth_config import init_auth_config, load_auth_config  # noqa: E402
from primebrick_sdk.auth_user_serializer import serialize_auth_user_to_headers  # noqa: E402
from primebrick_sdk.entity_router import make_entity_router  # noqa: E402
from primebrick_sdk.http_server import create_http_server  # noqa: E402

FIXTURE_AUTH_CONFIG = {"mode": "GATEWAY", "gateway": {"headers": {}}}
FIXTURE_DIR = Path(__file__).resolve().parents[3] / "tools" / "fixtures" / "entity-export"

_auth_ready = False


class FixtureAuthPort:
    async def load(self):
        return FIXTURE_AUTH_CONFIG


async def ensure_auth_config():
    global _auth_ready
    if _auth_ready:
        return
    init_auth_config(FixtureAuthPort())
    await load_auth_config()
    _auth_ready = True


def fixture_admin():
    return {
        "id": "u-admin-1",
        "idp_code": "loc",
        "email": "admin@example.com",
        "name": "Fixture Admin",
        "roles": ["admin"],
        "permissions": [],
        "is_admin": True,
        "is_system": False,
        "idp_org": "org-1",
        "idp_username": "fixture.admin",
    }


def fixture_export_meta():
    return {
        "entities_ns": "fixture_module",
        "uid": "uuid",
        "columns": [
            {"key": "uuid", "type": "string", "order": 1, "label_key": "fixture.uuid"},
            {"key": "code", "type": "string", "order": 2, "label_key": "fixture.code"},
            {"key": "display_name", "type": "string", "order": 3, "label_key": "fixture.display_name"},
            {"key": "amount", "type": "number", "order": 4, "label_key": "fixture.amount"},
            {"key": "created_at", "type": "datetime", "order": 5, "label_key": "fixture.created_at"},
            {
                "key": "valid_at",
                "type": "datetime",
                "order": 6,
                "label_key": "fixture.valid_at",
                "datetime_iana_toggle": {"record_iana_field": "valid_tz"},
            },
            {"key": "valid_tz", "type": "string", "order": 7, "label_key": "fixture.valid_tz"},
            # derivation-exercise surface — mirror of the reference fixture
            {"key": "enabled", "type": "boolean", "order": 8, "label_key": "fixture.enabled"},
            {
                "key": "price",
                "type": "number",
                "order": 9,
                "label_key": "fixture.price",
                "uom": {"kind": "currency", "field": "price_currency"},
                "pg_type": "numeric(12,2)",
            },
            {"key": "price_currency", "type": "string", "order": 10, "label_key": "fixture.price_currency"},
            {
                "key": "score",
                "type": "number",
                "order": 11,
                "label_key": "fixture.score",
                "uom": {"kind": "percent"},
                "pg_type": "numeric(5,4)",
            },
            {"key": "ratio", "type": "number", "order": 12, "label_key": "fixture.ratio", "pg_type": "numeric(10,3)"},
            {"key": "birthday", "type": "date", "order": 13, "label_key": "fixture.birthday"},
            {"key": "version", "type": "number", "order": 20, "label_key": "fixture.version"},
            {"key": "created_by", "type": "string", "order": 9, "label_key": "fixture.created_by"},
        ],
    }


def make_echo_service(rows):
    async def list_(query):
        return {"echo": "list", "query": query}

    def stream(_query):
        async def gen():
            for row in rows:
                yield row
        return gen()

    async def get(uuid):
        return {"echo": "get", "uuid": uuid}

    async def create(entity):
        return {"echo": "create", "entity": entity}

    async def update(uuid, entity):
        return {"echo": "update", "uuid": uuid, "entity": entity}

    async def delete(uuid, version):
        return {"echo": "delete", "uuid": uuid, "version": version}

    return SimpleNamespace(
        list=list_,
        stream=stream,
        get=get,
        create=create,
        update=update,
        delete=delete,
        clonable=False,
        auditable=False,
    )


EXPORT_PERMISSIONS = {
    "meta": ["fixture_entity.meta"],
    "list": ["fixture_entity.list"],
    "export": ["fixture_entity.export"],
    "get": ["fixture_entity.get"],
    "create": ["fixture_entity.create"],
    "update": ["fixture_entity.update"],
    "delete": ["fixture_entity.delete"],
}


def build_handler(inp):
    rows = inp.get("rows") or []
    export_in = inp.get("export") or {}
    dictionary = export_in.get("dict") or {}

    async def dict_resolver(_locale):
        return dictionary

    export_cfg = {
        "templates": {
            "xlsx": str(FIXTURE_DIR / "template.xlsx"),
            "html": str(FIXTURE_DIR / "template.html"),
        },
        "dict_resolver": dict_resolver,
    }
    # Mirror of the reference fixture: the fixture entity's dev explicitly
    # exports the full census INCLUDING the iana-helper valid_tz — the export
    # exists to exercise the toggle surface end-to-end, so the tz column is a
    # first-class export citizen here. input.export.columns still overrides.
    export_cfg["columns"] = export_in.get("columns") or [
        "uuid", "code", "display_name", "amount", "created_at", "valid_at", "valid_tz",
        "enabled", "price", "price_currency", "score", "ratio", "birthday",
    ]
    if export_in.get("entity_labels"):
        export_cfg["entity_labels"] = export_in["entity_labels"]
    if export_in.get("formats"):
        export_cfg["formats"] = export_in["formats"]

    permissions = dict(EXPORT_PERMISSIONS)
    for key, value in (inp.get("permissions") or {}).items():
        permissions[key] = value
    return make_entity_router(
        {
            "entity_name": "fixture_entity",
            "service": make_echo_service(rows),
            "permissions": permissions,
            "meta": fixture_export_meta(),
            "export": export_cfg,
        }
    )


def normalize_cell(cell):
    value = cell.value
    out = {}
    if isinstance(value, datetime):
        out["kind"] = "date"
        if value.tzinfo is not None:
            value = value.astimezone(datetime.now().astimezone().tzinfo)
        out["value"] = value.replace(tzinfo=None).strftime("%Y-%m-%dT%H:%M:%S")
    elif isinstance(value, bool):
        out["kind"] = "boolean"
        out["value"] = value
    elif isinstance(value, (int, float)):
        out["kind"] = "number"
        out["value"] = value
    elif value is None:
        out["kind"] = "blank"
        out["value"] = None
    else:
        out["kind"] = "string"
        out["value"] = str(value)
    number_format = cell.number_format
    if number_format and number_format != "General":
        out["number_format"] = number_format
    return out


def normalize_table(table):
    style = table.tableStyleInfo
    return {
        "name": table.name,
        "display_name": table.displayName,
        "ref": table.ref,
        "header_row": (table.headerRowCount or 0) > 0,
        "totals_row": (table.totalsRowCount or 0) > 0,
        "auto_filter_ref": table.autoFilter.ref if table.autoFilter is not None else None,
        "columns": [c.name for c in table.tableColumns],
        "style": {
            "theme": style.name if style is not None else None,
            "show_first_column": style.showFirstColumn is True if style is not None else False,
            "show_last_column": style.showLastColumn is True if style is not None else False,
            "show_row_stripes": style.showRowStripes is True if style is not None else False,
            "show_column_stripes": style.showColumnStripes is True if style is not None else False,
        },
    }


def xlsx_semantics(data):
    workbook = load_workbook(BytesIO(data))
    worksheets = []
    for ws in workbook.worksheets:
        rows = []
        max_col = ws.max_column
        for row in ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=max_col):
            row_no = row[0].row if row else 1
            rows.append({"row": row_no, "cells": [normalize_cell(cell) for cell in row]})
        worksheets.append({"name": ws.title, "rows": rows, "tables": [normalize_table(t) for t in ws.tables.values()]})
    return {"sheet_names": [ws.title for ws in workbook.worksheets], "worksheets": worksheets}


def capture_response(resp, body):
    headers = {}
    for key, value in resp.getheaders():
        lk = key.lower()
        if lk in ("content-type", "content-disposition"):
            headers[lk] = value
    content_type = headers.get("content-type", "")
    if resp.status == 200 and "spreadsheetml.sheet" in content_type:
        return {"status": resp.status, "headers": headers, "body_kind": "xlsx_semantics", "body": xlsx_semantics(body)}
    text = body.decode("utf-8")
    try:
        parsed = json.loads(text)
        return {"status": resp.status, "headers": headers, "body_kind": "json", "body": parsed}
    except Exception:
        return {"status": resp.status, "headers": headers, "body_kind": "text", "body": text}


def fire_probe(port, probe, identity_headers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"content-type": "application/json"}
        headers.update(identity_headers)
        body = json.dumps(probe["body"]) if probe.get("body") is not None else None
        conn.request(probe["method"], probe["path"], body=body, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        return capture_response(resp, data)
    finally:
        conn.close()


async def execute(inp):
    # Timezone pinning — mirror of the TS fixture (user-ratified multi-TZ
    # doctrine 2026-12-16): xlsx date cells roundtrip through server-local
    # time by product design, so the measurement pins input.tz — UTC when
    # undeclared — for the whole execution and restores afterwards.
    import time as _time
    tz = inp.get("tz") or "UTC"
    prev_tz = os.environ.get("TZ")
    os.environ["TZ"] = tz
    _time.tzset()
    try:
        return await execute_inner(inp)
    finally:
        if prev_tz is None:
            os.environ.pop("TZ", None)
        else:
            os.environ["TZ"] = prev_tz
        _time.tzset()


async def execute_inner(inp):
    await ensure_auth_config()
    identity_headers = serialize_auth_user_to_headers(fixture_admin(), FIXTURE_AUTH_CONFIG)
    server = await create_http_server(
        port=0,
        service_name="fixture-service",
        service_version="0.0.0-fixture",
        service_url="http://fixture-service.local",
        route_handler=build_handler(inp),
        internal_provenance="off",
    )
    try:
        responses = []
        for probe in inp.get("probes") or []:
            responses.append(await asyncio.to_thread(fire_probe, server.port, probe, identity_headers))
        return {"kind": "returned", "responses": responses}
    finally:
        await server.close()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "entity-export-engine-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "entity-export-engine-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


main()
