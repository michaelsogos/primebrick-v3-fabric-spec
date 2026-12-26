"""
entity-meta-derivation-testee (python) — thin stdin/stdout adapter over the
REAL python derivation machine (primebrick_dal.meta_derivation — the port of
getEntityPersistenceMeta + the decorator-registration semantics, W-DERIV.1).
Zero judgment: it materializes the wire-shaped declaration through the same
machinery the authoring plane consumes and reports the derivation output the
implementation produces. The refusal plane is contract: a validation refusal
is the OUTCOME, never a testee error — byte-exact against the reference
refusal, exactly like the TS adapter (W6.2).
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_DAL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-dal-py" / "src"
if not (_DAL_SRC / "primebrick_dal" / "meta_derivation.py").exists():
    print(f"testee fatal: implementation source not found at {_DAL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_DAL_SRC))

# meta_derivation resolves primebrick_core.sequence at import time
# (W-SEQNOW.1 — the sequence engine lives in core-py): the core sibling
# checkout must ride sys.path too, same freshness doctrine.
_CORE_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-core-py" / "src"
sys.path.insert(0, str(_CORE_SRC))

from primebrick_dal.meta_derivation import (  # noqa: E402
    JsError,
    derive_persistence_meta,
    materialize_decl,
    serialize_meta,
)


def derive_outcome(doc):
    """The derivation outcome exactly as the reference adapter captures it:
    positive — the serialized persistence meta; refusal — {thrown} with the
    byte-exact error text, the TS error-class prefix included ("TypeError: …"
    for python TypeError, "Error: …" for the JsError mirror of TS Error)."""
    try:
        spec = materialize_decl(doc)
        meta = derive_persistence_meta(spec)
        return serialize_meta(meta)
    except TypeError as exc:
        return {"thrown": f"TypeError: {exc}"}
    except JsError as exc:
        return {"thrown": f"Error: {exc}"}


def handle(req):
    if req.get("op") != "entity-meta-derivation-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "entity-meta-derivation-outcome", "v": derive_outcome(req["input"]["decl"])}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            print(json.dumps({"id": None, "ok": False, "error": f"bad request json: {exc}"}), flush=True)
            continue
        try:
            out = handle(req)
            print(json.dumps({"id": req.get("id"), "ok": True, "output": out}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req.get("id"), "ok": False, "error": f"{type(exc).__name__}: {exc}"}), flush=True)


if __name__ == "__main__":
    main()
