"""
brick-certification-testee (python) — thin stdin/stdout adapter over the
REAL python implementation under test (primebrick_sdk.brick_enrollment).
Per harness/testee-protocol.md: execute and report, never judge.

Ops: keypair-spki / artifact-hash / manifest-verify / pop-sign / pop-verify /
cert-sign / cert-verify / payload-proof-sign / payload-proof-verify.
Payload vectors encode bigint leaves tagged {"k":"bigint","v":"<digits>"} —
python has one integer type, so materialization is plain int (the coherence
is free).
"""

import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if sys.stdin.encoding and sys.stdin.encoding.lower() != "utf-8":
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

_IMPL_SRC = Path(__file__).resolve().parents[4] / "primebrick-v3-sdk-py" / "src"
if not (_IMPL_SRC / "primebrick_sdk" / "brick_enrollment.py").exists():
    print(f"testee fatal: implementation source not found at {_IMPL_SRC}", file=sys.stderr)
    sys.exit(2)
sys.path.insert(0, str(_IMPL_SRC))

from primebrick_sdk.brick_enrollment import (  # noqa: E402
    artifact_hash_of_manifest,
    verify_manifest_signature,
    sign_enrollment_pop,
    verify_enrollment_pop,
    sign_certificate,
    verify_certificate_offline,
    sign_service_payload,
    verify_service_payload_proof,
)

from primebrick_core.ed25519 import derive_public  # noqa: E402

_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")


def materialize(node):
    if isinstance(node, dict):
        if set(node.keys()) == {"k", "v"} and node.get("k") == "bigint":
            return int(node["v"])
        return {key: materialize(child) for key, child in node.items()}
    if isinstance(node, list):
        return [materialize(child) for child in node]
    return node


def protocol_json_dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def handle(req: dict) -> dict:
    rid = req.get("id")
    op = req.get("op")
    i = req.get("input") or {}
    try:
        if op == "keypair-spki":
            seed = bytes.fromhex(i["seed_hex"])
            raw_pub = derive_public(seed)
            spki = _SPKI_PREFIX + raw_pub
            import base64

            return {"id": rid, "ok": True, "output": {
                "k": "object",
                "v": {"pub_raw_hex": raw_pub.hex(), "spki_base64": base64.b64encode(spki).decode("ascii")},
            }}

        if op == "artifact-hash":
            return {"id": rid, "ok": True, "output": {"k": "string", "v": artifact_hash_of_manifest(materialize(i["manifest"]))}}

        if op == "manifest-verify":
            return {"id": rid, "ok": True, "output": {"k": "bool", "v": verify_manifest_signature(materialize(i["manifest"]))}}

        if op == "pop-sign":
            sig = sign_enrollment_pop(materialize(i["unsigned_request"]), bytes.fromhex(i["seed_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "string", "v": sig}}

        if op == "pop-verify":
            return {"id": rid, "ok": True, "output": {"k": "bool", "v": verify_enrollment_pop(materialize(i["request"]))}}

        if op == "cert-sign":
            cert = sign_certificate(materialize(i["unsigned_cert"]), bytes.fromhex(i["kms_seed_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "string", "v": cert["signature"]}}

        if op == "cert-verify":
            verdict = verify_certificate_offline(materialize(i["certificate"]), bytes.fromhex(i["kms_pub_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "bool", "v": verdict}}

        if op == "payload-proof-sign":
            sig = sign_service_payload(materialize(i["payload"]), bytes.fromhex(i["seed_hex"]))
            return {"id": rid, "ok": True, "output": {"k": "string", "v": sig}}

        if op == "payload-proof-verify":
            verdict = verify_service_payload_proof(
                materialize(i["payload"]), i["payload_signature"], materialize(i["certificate"])
            )
            return {"id": rid, "ok": True, "output": {"k": "bool", "v": verdict}}

        return {"id": rid, "ok": False, "error": f"unknown op {op!r}"}
    except Exception as exc:
        return {"id": rid, "ok": False, "error": f"{type(exc).__name__}: {exc}"}


def main() -> None:
    for line in sys.stdin:
        if not line.strip():
            continue
        req = json.loads(line)
        sys.stdout.write(protocol_json_dumps(handle(req)) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
