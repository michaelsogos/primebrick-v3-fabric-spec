"""logger-format python worker — mirror of the TS worker: invokes the REAL
python loggers in a fresh process (color detection is module-load-time, one
worker per case with the case color env).
stdin: full JSON {layer, level, msg, meta?, tags?} — stdout: {"line": ...}."""
import sys, json, io

req = json.loads(sys.stdin.read())
meta = req.get("meta")  # null on the wire means absent — same coercion as the TS worker

if req["layer"] == "floor":
    import primebrick_core.logger as floor

    floor.wire_core_console_transport({"service": "logfixture", "version": "1.0.0"})
    buf_out, buf_err = io.StringIO(), io.StringIO()
    real_out, real_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = buf_out, buf_err
    try:
        getattr(floor.logger, req["level"])(req["msg"], meta if meta is not None else None)
    finally:
        sys.stdout, sys.stderr = real_out, real_err
    line = buf_out.getvalue() + buf_err.getvalue()
    sys.stdout.write(json.dumps({"line": line}) + "\n")
else:
    import primebrick_sdk.logger as host

    host.set_log_options({"service": "logfixture", "version": "1.0.0", "level": "debug"})
    m = dict(meta) if meta else None
    tags = req.get("tags")
    if tags:
        m = m or {}
        m["tags"] = tags
    sys.stdout.write(json.dumps({"line": host.format_line(req["level"], req["msg"], m)}) + "\n")
