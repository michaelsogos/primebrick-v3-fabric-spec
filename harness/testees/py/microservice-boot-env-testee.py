"""microservice-boot-env python testee — real python env preflight contract."""
import json,sys,tempfile,os,shutil
from pathlib import Path
for stream in (sys.stdout,sys.stdin,sys.stderr):
    if stream.encoding and stream.encoding.lower()!="utf-8": stream.reconfigure(encoding="utf-8",errors="replace")
ROOT=Path(__file__).resolve().parents[4]; SRC=ROOT/"primebrick-v3-sdk-py"/"src"; sys.path.insert(0,str(SRC))
from primebrick_sdk.env_validator import assert_db_env,assert_valid_schema_list,require_env
ENV_SCHEMA={"CUSTOM_REQUIRED":{"required":True,"description":"fixture required value"},"CUSTOM_DEFAULTED":{"required":False,"default":"fallback-value"}}
def execute(inp):
    import re
    keys=[k for k in os.environ if re.match(r"^(DATABASE_|DB_|CUSTOM_)",k)]; saved={k:os.environ.get(k) for k in keys}
    for k in keys: os.environ.pop(k,None)
    cwd=tempfile.mkdtemp(prefix="boot-env-fixture-")
    try:
        if "database_url" in inp: os.environ["DATABASE_URL"]=inp["database_url"]
        if "custom_required" in inp: os.environ["CUSTOM_REQUIRED"]=inp["custom_required"]
        for k,v in (inp.get("process_extra") or {}).items(): os.environ[k]=v
        if "dotenv" in inp: (Path(cwd)/".env").write_text(inp["dotenv"],encoding="utf-8")
        try:
            db=assert_db_env(cwd); env=require_env(ENV_SCHEMA); schemas=assert_valid_schema_list(inp["schemas"])
            return {"kind":"resolved","database_url":db["url"],"env":env,"schemas":schemas}
        except Exception as e: return {"kind":"threw","error_name":"Error","message":str(e)}
    finally:
        for k in [k for k in os.environ if re.match(r"^(DATABASE_|DB_|CUSTOM_)",k)]: os.environ.pop(k,None)
        for k,v in saved.items():
            if v is not None: os.environ[k]=v
        shutil.rmtree(cwd,ignore_errors=True)
for line in sys.stdin:
    if not line.strip(): continue
    req=json.loads(line)
    try:
        if req.get("op")!="microservice-boot-env-run": raise RuntimeError("unknown op")
        resp={"id":req["id"],"ok":True,"output":{"k":"microservice-boot-env-outcome","v":execute(req["input"])}}
    except Exception as e: resp={"id":req.get("id"),"ok":False,"error":str(e)}
    sys.stdout.write(json.dumps(resp)+"\n"); sys.stdout.flush()
