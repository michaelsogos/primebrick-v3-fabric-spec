"""
schema-domain-testee (python) — thin stdin/stdout adapter over the REAL
python schema-domain port (primebrick-v3-dal-py schema_domain). Per
harness/testee-protocol.md: execute the declared scenario, report the raw
outcome — never mask, never judge. Connection scenarios run against live
PG with the real session-configuration path; SHOW values are read back on
the same connection.
"""

import json
import os
import re
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_IMPL_SRC / "primebrick_dal" / "schema_domain.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

import psycopg  # noqa: E402

from primebrick_dal.schema_domain import (  # noqa: E402
    configure_connection_session,
    configure_schema_domain,
    reset_schema_domain,
    resolve_entity_schema,
)

_ROOT = Path(__file__).resolve().parents[4]


def connection_string() -> str:
    env = os.environ.get("DATABASE_URL")
    if env:
        return env
    env_path = _ROOT / "primebrick-dal-v3" / ".env"
    m = re.search(r"DATABASE_URL\s*=\s*(\S+)", env_path.read_text(encoding="utf-8"))
    if not m:
        raise RuntimeError("DATABASE_URL missing — fixture env undocumented")
    return m.group(1).strip().strip('"').strip("'")


def format_thrown(exc: Exception) -> dict:
    js_name = getattr(exc, "js_name", None) or getattr(type(exc), "js_name", None)
    code = getattr(exc, "code", None) or getattr(type(exc), "code", None)
    if js_name:
        return {"kind": "thrown", "error": f"{js_name}: {exc}", "error_code": code}
    return {"kind": "thrown", "error": f"{type(exc).__name__}: {exc}", "error_code": code}


def execute_scenario(scenario: dict) -> dict:
    kind = scenario["kind"]
    inp = scenario["input"]
    reset_schema_domain()
    try:
        if kind == "configure":
            try:
                domain = configure_schema_domain(inp.get("schemas"), inp.get("sharedTables") or [])
                return {
                    "kind": "returned",
                    "value": {
                        "primary": domain.primary,
                        "allowed": list(domain.allowed),
                        "sharedTables": sorted(domain.shared_tables),
                    },
                }
            except Exception as exc:
                return format_thrown(exc)
            finally:
                reset_schema_domain()

        if kind == "resolve":
            try:
                if inp.get("domainSchemas"):
                    configure_schema_domain(inp["domainSchemas"], inp.get("sharedTables") or [])
                resolved = resolve_entity_schema(
                    table_schema=inp.get("tableSchema"),
                    table_name=inp.get("tableName"),
                )
                return {"kind": "returned", "value": {"resolved": resolved}}
            except Exception as exc:
                return format_thrown(exc)
            finally:
                reset_schema_domain()

        if kind == "connection":
            conn = psycopg.connect(connection_string(), autocommit=True)
            try:
                configure_connection_session(
                    conn,
                    schemas=inp.get("schemas"),
                    statement_timeout_ms=inp.get("statementTimeoutMs"),
                    application_name=inp.get("applicationName"),
                )
                def show(setting):
                    cur = conn.execute(f"SHOW {setting}")
                    return cur.fetchone()[0]

                return {
                    "kind": "returned",
                    "value": {
                        "search_path": show("search_path"),
                        "statement_timeout": show("statement_timeout"),
                        "application_name": show("application_name"),
                    },
                }
            finally:
                conn.close()

        raise RuntimeError(f"unknown scenario kind {kind}")
    finally:
        reset_schema_domain()


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "schema-domain-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "schema-domain-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
