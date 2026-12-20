"""
schema-ddl-generation-testee (python) — thin stdin/stdout adapter over the
REAL python implementation. Zero judgment: reports the emission output the
implementation produces today.

The measured truth of the frontier: python has NO schema-diff pipeline —
no entity snapshot, no compare, no patch emitter (primebrick-dal-py carries
entity declarations, sqlgen and the migrations machinery, nothing else).
The implementation therefore emits NOTHING for every scenario: the empty
patch IS the honest output, and the runner measures the full drift against
the reference bytes. As the emission wave lands in the implementation, the
output gains substance here and the measured frontier shrinks — never by
editing this adapter's honesty.
"""

import json
import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")


def emit_outcome(_input):
    """No DDL emission machinery exists in the python implementation today —
    the empty patch is the truthful output, the drift is the measured frontier."""
    return {"patch": ""}


def handle(req):
    if req.get("op") != "schema-ddl-generation-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "schema-ddl-generation-outcome", "v": emit_outcome(req["input"])}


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
