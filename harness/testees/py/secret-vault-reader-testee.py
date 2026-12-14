"""secret-vault-reader python testee — thin adapter over the REAL python reader, live PG."""
import asyncio, base64, json, os, re, sys
from pathlib import Path
for stream in (sys.stdout, sys.stdin, sys.stderr):
    if stream.encoding and stream.encoding.lower() != "utf-8":
        stream.reconfigure(encoding="utf-8", errors="replace")
ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "primebrick-v3-sdk-py" / "src"))
sys.path.insert(0, str(ROOT / "primebrick-v3-core-py" / "src"))
import psycopg
from psycopg.rows import dict_row
from primebrick_sdk.secret_vault import SecretVaultReader
from primebrick_sdk.message_key_provider import MessageKeyProvider

VAULT_SCHEMA = "fabric_spec_vault"
SCOPE = "global"
NAME = "service_message_key_material"
PART_A = "fixture-part-a"
GEN1 = "FIXTURE-FAKE-part-b-gen-1"
GEN2 = "FIXTURE-FAKE-part-b-gen-2"

DDL = (
    'CREATE TABLE "%s".secret_vault_generations ('
    "scope text NOT NULL, name text NOT NULL, generation bigint NOT NULL, "
    "material text NOT NULL, rotated_at timestamptz NOT NULL DEFAULT now(), "
    "crypto_scheme text NOT NULL DEFAULT 'raw-v1', PRIMARY KEY (scope, name, generation))"
)


def connection_string():
    env = os.environ.get("DATABASE_URL")
    if env:
        return env
    m = re.search(r"DATABASE_URL\s*=\s*(\S+)", (ROOT / "primebrick-dal-v3" / ".env").read_text(encoding="utf-8"))
    if not m:
        raise RuntimeError("DATABASE_URL missing — fixture env undocumented")
    return m.group(1).strip().strip('"').strip("'")


class PsycopgVaultPool:
    """structural SqlPoolPort over psycopg — the adapter the owning DAL supplies."""

    def __init__(self, conn):
        self._conn = conn

    async def query(self, text, params):
        return self._conn.execute(text, params).fetchall()


def reset_schema(conn):
    conn.execute('DROP SCHEMA IF EXISTS "%s" CASCADE' % VAULT_SCHEMA)
    conn.execute('CREATE SCHEMA "%s"' % VAULT_SCHEMA)
    conn.execute(DDL % VAULT_SCHEMA)


def insert_row(conn, scope, name, generation, material):
    conn.execute(
        'INSERT INTO "%s".secret_vault_generations (scope, name, generation, material) VALUES (%%s, %%s, %%s, %%s)' % VAULT_SCHEMA,
        (scope, name, generation, material),
    )


def b64(key):
    return base64.urlsafe_b64encode(key).decode().rstrip("=") if key else None


async def execute(inp):
    scenario = inp["scenario"]
    if scenario == "invalid-schema-throws":
        try:
            SecretVaultReader(None, "bad;drop")
            return {"threw": False}
        except ValueError as e:
            return {"threw": True, "error_message": str(e)}
    conn = psycopg.connect(connection_string(), autocommit=True, row_factory=dict_row)
    try:
        reset_schema(conn)
        if scenario in ("read-window-two-generations", "reader-feeds-message-key-provider"):
            insert_row(conn, SCOPE, NAME, 2, GEN2)
            insert_row(conn, SCOPE, NAME, 1, GEN1)
        elif scenario == "read-single-generation":
            insert_row(conn, SCOPE, NAME, 1, GEN1)
        elif scenario == "unknown-ref-returns-null":
            insert_row(conn, "other-scope", "other_name", 1, GEN1)
        elif scenario != "empty-vault-returns-null":
            raise RuntimeError("unknown scenario " + scenario)
        pool = PsycopgVaultPool(conn)
        reader = SecretVaultReader(pool, VAULT_SCHEMA)
        if scenario == "reader-feeds-message-key-provider":
            async def read():
                return await reader.read_generations(SCOPE, NAME)

            provider = MessageKeyProvider(read, PART_A, 60_000)
            await provider.refresh()
            current = provider.current_key()
            return {
                "ready": provider.ready(),
                "generation": current["generation"] if current else None,
                "key": b64(current["key"]) if current else None,
            }
        return {"outcome": await reader.read_generations(SCOPE, NAME)}
    finally:
        conn.close()


for line in sys.stdin:
    if not line.strip():
        continue
    req = json.loads(line)
    try:
        if req.get("op") != "secret-vault-reader-run":
            raise RuntimeError("unknown op")
        out = asyncio.run(execute(req["input"]))
        resp = {"id": req["id"], "ok": True, "output": {"k": "secret-vault-reader-outcome", "v": out}}
    except Exception as e:
        resp = {"id": req.get("id"), "ok": False, "error": str(e)}
    sys.stdout.write(json.dumps(resp) + "\n")
    sys.stdout.flush()
