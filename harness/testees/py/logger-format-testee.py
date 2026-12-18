"""logger-format python testee — replays golden cases through the python worker."""
import sys, json, os, subprocess
from pathlib import Path
sys.stdout = sys.stdout

MASK_TS = __import__("re").compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z")
WORKER = os.path.join(os.path.dirname(__file__), "logger-format-worker.py")
PYTHON = os.environ.get("PRIMEBRICK_PYTHON_BIN", sys.executable)
# self-mounting path math — harness/testees/py/<file> → workspace root, the
# SAME parents[N] design every testee uses: resolves host-native on the host
# target and /ws-correct inside the dev container, never machine-specific.
_ROOT = Path(__file__).resolve().parents[4]
ENV_PATHS = [str(_ROOT / "primebrick-v3-sdk-py" / "src"), str(_ROOT / "primebrick-v3-core-py" / "src")]

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    try:
        if req.get("op") != "logger-format-run":
            raise ValueError(f"unknown op {req.get('op')}")
        inp = req["input"]
        env = dict(os.environ)
        env.pop("NO_COLOR", None)
        env.pop("FORCE_COLOR", None)
        env["FORCE_COLOR" if inp["color"] else "NO_COLOR"] = "1"
        env["PYTHONPATH"] = os.pathsep.join(ENV_PATHS)
        proc = subprocess.run(
            [PYTHON, WORKER],
            input=json.dumps({"layer": inp["layer"], "level": inp["level"], "msg": inp["msg"], "meta": inp.get("meta"), "tags": inp.get("tags")}),
            capture_output=True, text=True, env=env, timeout=20,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"worker failed: {proc.stderr[:300]}")
        out = json.loads(proc.stdout.strip().splitlines()[-1])
        resp = {"id": req["id"], "ok": True, "output": {"k": "logger-format-outcome", "v": {"line": MASK_TS.sub("<ts>", out["line"])}}}
    except Exception as e:
        resp = {"id": req["id"], "ok": False, "error": str(e)}
    sys.stdout.write(json.dumps(resp) + "\n")
    sys.stdout.flush()
