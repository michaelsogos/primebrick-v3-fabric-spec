"""migrations-testee (py) — the WP6 behavioral-on-real-DB conformance port.

Implements the migrations-run scenario contract of harness/testee-protocol.md
natively — never reading the TS fixture, as the protocol mandates: reset the
fixture schema, seed config when declared, materialize patch bytes verbatim,
sign the manifest with a throwaway ed25519 keypair (scaffolding), execute the
measured run through the REAL python migration engine, report the raw captured
outcome — never mask the tmp path, never judge.

Outcome key order is contract (the runner's deepEqual is order-sensitive):
projections are built in the exact golden key order.
"""

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

# the implementation is the input — sibling source checkout, never an installed package
sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"))

import psycopg  # noqa: E402

from primebrick_dal.migrations.engine import (  # noqa: E402
    bare_server_message,
    normalize_patch_eol,
    run_migrations,
    sha256_hex,
)
from primebrick_dal.migrations.manifest import generate_keypair, sign_manifest  # noqa: E402

MIG_SCHEMA = "fabric_spec_mig"
MIG_ACTOR = "fixture-actor"


def connect():
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL missing — the harness passes it per the WP6 decision of record")
    return psycopg.connect(url, autocommit=True)


def reset_mig_schema(conn) -> None:
    conn.execute(f'DROP SCHEMA IF EXISTS "{MIG_SCHEMA}" CASCADE')


def project_registry(conn) -> list:
    try:
        rows = conn.execute(
            f'SELECT patch_name, status, attempts, atomic, error FROM "{MIG_SCHEMA}".primebrick_database_patches ORDER BY patch_name'
        ).fetchall()
    except Exception:
        return []
    out = []
    for patch_name, status, attempts, atomic, error in rows:
        row = {"patch_name": patch_name, "status": status, "attempts": attempts, "atomic": atomic}
        if error:
            row["error"] = error
        out.append(row)
    return out


def project_result(res) -> dict:
    out = {
        "mode": res.mode,
        "degraded": res.degraded,
        "applied": res.applied,
        "failed": [{"patch_name": f["patch_name"], "error": f["error"]} for f in res.failed],
        "pendingReview": res.pendingReview,
        "skipped": res.skipped,
        "securityEvents": res.securityEvents,
    }
    if res.nextMode is not None:
        out["nextMode"] = res.nextMode
    return out


def materialize_run(spec: dict, directory: str, patches_dir: str, key: dict) -> None:
    for p in spec["patches"]:
        with open(os.path.join(patches_dir, f"{p['name']}.sql"), "w", encoding="utf-8", newline="") as fh:
            fh.write(p["sql"])
    if spec["manifest"] == "valid":
        patches = {}
        for p in spec["patches"]:
            patches[p["name"]] = sha256_hex(normalize_patch_eol(p.get("signed_sql", p["sql"])))
        manifest = sign_manifest(
            {"version": 1, "key_id": "fixture-release-key", "issued_at": "2025-01-01T00:00:00.000Z", "patches": patches},
            key["priv"],
        )
        with open(os.path.join(directory, "MANIFEST.json"), "w", encoding="utf-8", newline="") as fh:
            json.dump(manifest, fh, indent=2)
        with open(os.path.join(directory, "keys.json"), "w", encoding="utf-8", newline="") as fh:
            json.dump([{"key_id": "fixture-release-key", "algo": "ed25519", "public_key": key["pub"], "trust": "release"}], fh)
    else:
        for fname in ("MANIFEST.json", "keys.json"):
            fp = os.path.join(directory, fname)
            if os.path.exists(fp):
                os.remove(fp)


def execute_run(conn, spec: dict, directory: str, patches_dir: str) -> dict:
    opts = spec.get("options", {})
    try:
        res = run_migrations(
            conn,
            schema=MIG_SCHEMA,
            patches_dir=patches_dir,
            actor=MIG_ACTOR,
            first_boot=bool(opts.get("firstBoot", False)),
            approved_reviews=opts.get("approvedReviews", []),
        )
        return {"kind": "returned", "result": project_result(res), "registry": project_registry(conn)}
    except Exception as err:
        message = bare_server_message(err) if isinstance(err, psycopg.Error) else str(err)
        return {"kind": "thrown", "error": message, "registry": project_registry(conn)}


def execute_scenario(conn, scenario: dict) -> dict:
    reset_mig_schema(conn)
    if scenario.get("seed_config_mode") == "check":
        conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{MIG_SCHEMA}"')
        conn.execute(f'CREATE TABLE "{MIG_SCHEMA}".config_entries (key text PRIMARY KEY, value text NOT NULL)')
        conn.execute(f"INSERT INTO \"{MIG_SCHEMA}\".config_entries (key, value) VALUES ('db_migration.mode', 'check')")
    directory = tempfile.mkdtemp(prefix="fabric-mig-")
    patches_dir = os.path.join(directory, "patches")
    os.makedirs(patches_dir, exist_ok=True)
    # FIXTURE-FAKE scaffolding: per-scenario ed25519 keypair, never captured
    key = generate_keypair()
    try:
        runs = scenario["scenario"]
        for spec in runs[:-1]:
            materialize_run(spec, directory, patches_dir, key)
            execute_run(conn, spec, directory, patches_dir)  # arrangement — outcome discarded
        measured = runs[-1]
        materialize_run(measured, directory, patches_dir, key)
        return execute_run(conn, measured, directory, patches_dir)
    finally:
        shutil.rmtree(directory, ignore_errors=True)
        reset_mig_schema(conn)  # leave no residue in the shared dev database


def main() -> None:
    conn = connect()
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req = json.loads(line)
            try:
                if req.get("op") != "migrations-run":
                    raise ValueError(f"unknown op {req.get('op')}")
                outcome = execute_scenario(conn, req["input"])
                resp = {"id": req["id"], "ok": True, "output": {"k": "migration-outcome", "v": outcome}}
            except Exception as e:
                resp = {"id": req.get("id"), "ok": False, "error": str(e)}
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    finally:
        conn.close()


if __name__ == "__main__":
    main()
