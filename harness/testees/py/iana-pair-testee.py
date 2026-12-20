"""
iana-pair-testee (python) — thin stdin/stdout adapter reporting the TRUTHFUL
output of the python implementation for the datetime/zone pair-validation
surface. Per harness/testee-protocol.md iana-pair-run op.

HONEST FRONTIER NOTE: python has no field-validation machinery at all —
grep check_entity_fields / incomplete_pair / entity_field_validator over
primebrick-v3-dal-py and primebrick-v3-sdk-py returns zero hits (MP-06
evidence, verified in session). The python write path applies NO pair
atomicity enforcement: a write carrying exactly one of the instant/zone
pair is ACCEPTED, always. The truthful output of the python implementation
for every validation scenario is therefore: zero issues at the core level,
the envelope returned at the http level. The measured drift against the
reference outcomes IS the port frontier (registry/python-expectations
designed-red entry) — never a stub failure, never a simulated throw: it is
what python genuinely does today, and it is genuinely wrong.
"""

import json
import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")


def emit_outcome(input_scenario):
    """No validation machinery exists in the python implementation today —
    acceptance is the truthful output, the drift is the measured frontier."""
    entity = (input_scenario.get("op") or {}).get("entity") or {}
    return {
        "core": {"issues": []},
        "http": {"kind": "returned", "result": {"entity": entity}},
    }


def handle(req):
    if req.get("op") != "iana-pair-run":
        raise ValueError(f"unsupported op {req.get('op')}")
    return {"k": "iana-pair-outcome", "v": emit_outcome(req["input"])}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        try:
            out = handle(req)
            resp = {"id": req["id"], "ok": True, "output": out}
        except Exception as exc:
            resp = {"id": req.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
