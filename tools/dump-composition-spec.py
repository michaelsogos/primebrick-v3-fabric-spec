"""Dump the composed OpenAPI document of the boilerplate brick — canonical
serialization (sorted keys, compact separators) for byte-stable comparison.

The byte-parity measurement artifact of W-TYPES.1: the composition input
changed shape (typed contracts), the composed document must not change one
byte. Importing boilerplate.service_routes is side-effect free by contract;
build_route_handler() composes lazily.
"""

import json
import sys

sys.path.insert(0, "/brick/src")

from boilerplate.service_routes import build_route_handler

handler = build_route_handler()
spec = getattr(handler, "spec", None)
if spec is None:
    print("FATAL: composed handler carries no .spec", file=sys.stderr)
    sys.exit(1)

sys.stdout.write(json.dumps(spec, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
