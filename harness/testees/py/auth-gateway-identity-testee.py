"""auth-gateway-identity-testee (python) — thin stdin/stdout adapter over the
REAL python auth units. Pure surface: fixture inputs, no broker. The testee
reports raw outcomes projected onto the golden contract shape — never masks,
never judges.

Projection note: the python implementation is pythonic internally (snake_case
is_admin/is_system); the golden outcome shape mirrors the TS object field
names (isAdmin/isSystem). The projection here is the contract boundary —
exactly like every other behavioral surface.
"""

import asyncio
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if sys.stderr.encoding and sys.stderr.encoding.lower() != "utf-8":
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk/auth_user_serializer.py"),):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

import primebrick_sdk.auth_config as auth_config  # noqa: E402
from primebrick_sdk.auth_user_serializer import (  # noqa: E402
    deserialize_auth_user_from_headers,
    serialize_auth_user_to_headers,
)
from primebrick_sdk.auth_verify import AuthError, verify_auth_gateway_resolved  # noqa: E402

FIXTURE_AUTH_CONFIG = {"mode": "GATEWAY", "gateway": {"headers": {}}}


def project_user(user):
    """Project onto the golden contract shape — TS field names, permissions
    as array in insertion order, absent locale stays absent."""
    if user is None:
        return None
    out = {
        "id": user.get("id"),
        "idp_code": user.get("idp_code"),
        "email": user.get("email"),
        "name": user.get("name"),
        "roles": list(user.get("roles") or []),
        "permissions": list(user.get("permissions") or []),
        "isAdmin": user.get("is_admin") is True,
        "isSystem": user.get("is_system") is True,
        "idp_org": user.get("idp_org"),
    }
    # presence-conditional, positionally exact — mirror of the reference
    # projection: deepEqual compares keys positionally
    if "org_uuid" in user:
        out["org_uuid"] = user["org_uuid"]
    if "team_uuids" in user:
        out["team_uuids"] = list(user["team_uuids"])
    out["idp_username"] = user.get("idp_username")
    if "locale" in user:
        out["locale"] = user["locale"]
    return out


def user_from_input(data):
    return {
        "id": data.get("id"),
        "idp_code": data.get("idp_code"),
        "email": data.get("email"),
        "name": data.get("name"),
        "roles": list(data.get("roles") or []),
        "permissions": list(data.get("permissions") or []),
        "is_admin": data.get("isAdmin") is True,
        "is_system": data.get("isSystem") is True,
        "idp_org": data.get("idp_org"),
        "idp_username": data.get("idp_username"),
        **({"org_uuid": data["org_uuid"]} if "org_uuid" in data else {}),
        **({"team_uuids": list(data["team_uuids"])} if "team_uuids" in data else {}),
        **({"locale": data["locale"]} if "locale" in data else {}),
    }


class FixturePort:
    def __init__(self, config):
        self.config = config

    async def load(self):
        return self.config


async def execute_scenario(input_data):
    op = input_data["op_kind"]

    if op == "cache_load_before_init":
        # MUST run before any init in this process — catalog ordering contract.
        error = None
        try:
            await auth_config.load_auth_config()
        except Exception as exc:
            error = str(exc)
        return {"kind": "returned", "error": error}

    if op == "cache_get_before_load":
        auth_config.init_auth_config(FixturePort({**FIXTURE_AUTH_CONFIG, "roles_path": "v1-marker"}))
        error = None
        try:
            auth_config.get_auth_config()
        except Exception as exc:
            error = str(exc)
        return {"kind": "returned", "error": error}

    if op == "cache_load_invalidate_reload":
        port = FixturePort({**FIXTURE_AUTH_CONFIG, "roles_path": "v1-marker"})
        auth_config.init_auth_config(port)
        await auth_config.load_auth_config()
        loaded_first = auth_config.get_auth_config().get("roles_path")
        # mutate the port behind the cache — the cache must NOT see it
        port.config = {**FIXTURE_AUTH_CONFIG, "roles_path": "v2-marker"}
        stale_after_mutation = auth_config.get_auth_config().get("roles_path")
        auth_config.invalidate_auth_config()
        error_after = None
        try:
            auth_config.get_auth_config()
        except Exception as exc:
            error_after = str(exc)
        await auth_config.load_auth_config()
        return {
            "kind": "returned",
            "loaded_first": loaded_first,
            "stale_after_mutation": stale_after_mutation,
            "error_after_invalidate": error_after,
            "loaded_second": auth_config.get_auth_config().get("roles_path"),
        }

    if op == "serialize":
        headers = serialize_auth_user_to_headers(user_from_input(input_data.get("user") or {}), FIXTURE_AUTH_CONFIG)
        return {"kind": "returned", "headers": headers}

    if op == "deserialize":
        user = deserialize_auth_user_from_headers(input_data.get("headers") or {}, FIXTURE_AUTH_CONFIG)
        return {"kind": "returned", "user": project_user(user)}

    if op == "verify":
        error = None
        error_code = None
        user = None
        try:
            user = project_user(await verify_auth_gateway_resolved(input_data.get("headers") or {}, FIXTURE_AUTH_CONFIG))
        except AuthError as exc:
            error = str(exc)
            error_code = exc.internal_code
        except Exception as exc:
            error = str(exc)
        return {"kind": "returned", "user": user, "error": error, "error_code": error_code}

    raise RuntimeError(f"unknown op_kind {op}")


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "auth-gateway-identity-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = asyncio.run(execute_scenario(req["input"]))
            resp = {"id": req["id"], "ok": True, "output": {"k": "auth-gateway-identity-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
