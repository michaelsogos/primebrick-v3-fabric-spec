"""
nav-derivation-testee (python) — thin stdin/stdout adapter over the python
nav derivation machinery under test (primebrick-v3-sdk-py). The scenario
documents are snake_case wire-shaped — the testee converts them into the
typed authoring contracts exactly like the reference fixture converts them
into TS objects (the mapping layer lives in the instrumentation, never in
the derivation). Reports raw outcomes — never masks, never judges.
"""
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_ROOT = Path(__file__).resolve().parents[4]
_SDK_SRC = _ROOT / "primebrick-v3-sdk-py" / "src"
_CORE_SRC = _ROOT / "primebrick-v3-core-py" / "src"
for src, probe in ((_SDK_SRC, "primebrick_sdk"), (_CORE_SRC, "primebrick_core")):
    if not (src / probe).exists():
        print(f"testee fatal: implementation source not found at {src}", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, str(src))

# The derivation machinery under test — the W3 surface. Absent module = the
# RED this wave exists to close.
try:
    from primebrick_sdk.nav_derivation import derive_entity_nav  # noqa: E402
    from primebrick_sdk.service_routes import EntityPermissions, EntityRouteDecl  # noqa: E402
except ImportError as exc:
    print(f"testee fatal: nav derivation machinery missing — {exc}", file=sys.stderr)
    sys.exit(2)

from types import SimpleNamespace  # noqa: E402


def to_py_service(service):
    """Mirror of toTsService — the measurement service is a pure facet
    carrier (the derivation never invokes methods). No key renaming: python
    reads the snake_case vocabulary natively; the carrier only needs
    attribute access, mirroring the object shape production services have."""
    if service is None:
        return None
    return SimpleNamespace(**service)


def to_py_permissions(permissions):
    """The measurement documents carry the single-string shorthand
    (`"list": "fixture.x"` for `["fixture.x"]`) — truthiness is all the
    derivation reads, so the shorthand is semantics-preserving. The typed
    contract accepts lists only: the shorthand normalizes HERE, in the
    instrumentation, never in the contract."""
    if not permissions:
        return EntityPermissions()
    normalized = {
        action: [value] if isinstance(value, str) else value
        for action, value in permissions.items()
    }
    return EntityPermissions(**normalized)


def to_py_decl(decl):
    """Mirror of toTsDecl — snake wire documents become the typed authoring
    contracts the production derivation consumes."""
    return EntityRouteDecl(
        entity_name=decl["entity_name"],
        service=to_py_service(decl.get("service")),
        permissions=to_py_permissions(decl.get("permissions")),
        meta=decl.get("meta"),
        nav=False if decl.get("nav") is False else None,
    )


def format_error(exc: Exception):
    js_name = getattr(exc, "js_name", None) or getattr(type(exc), "js_name", None)
    code = getattr(exc, "code", None) or getattr(type(exc), "code", None)
    if js_name:
        return f"{js_name}: {exc}", code
    return f"{type(exc).__name__}: {exc}", code


def execute_scenario(scenario):
    """Mirror of tools/nav-derivation-fixture.ts executeNavScenario — snake
    documents consumed natively; the absent nav skeleton travels as None;
    the absent result is encoded null exactly like the reference."""
    try:
        nav = scenario["nav"]  # None encodes the absent declaration
        opts = {
            "module_code": scenario["opts"]["module_code"],
            "suppress_entities": set(scenario["opts"].get("suppress_entities") or []),
        }
        derived = derive_entity_nav([to_py_decl(d) for d in scenario["decls"]], nav, opts)
        return {"kind": "returned", "result": derived}
    except Exception as exc:
        error, code = format_error(exc)
        return {"kind": "thrown", "error": error, "error_code": code}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            if req.get("op") != "nav-derivation-run":
                raise RuntimeError(f"unknown op {req.get('op')}")
            outcome = execute_scenario(req["input"])
            resp = {"id": req["id"], "ok": True, "output": {"k": "nav-derivation-outcome", "v": outcome}}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
