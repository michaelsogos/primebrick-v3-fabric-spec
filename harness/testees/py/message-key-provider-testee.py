"""message-key-provider python testee — thin adapter over real provider."""
import asyncio,base64,json,sys
from pathlib import Path
for stream in (sys.stdout,sys.stdin,sys.stderr):
    if stream.encoding and stream.encoding.lower()!="utf-8": stream.reconfigure(encoding="utf-8",errors="replace")
ROOT=Path(__file__).resolve().parents[4]; sys.path.insert(0,str(ROOT/"primebrick-v3-sdk-py"/"src")); sys.path.insert(0,str(ROOT/"primebrick-v3-core-py"/"src"))
from primebrick_sdk.message_key_provider import MessageKeyProvider
PART_A="fixture-part-a"
MATERIAL_12={"generation":2,"generations":{"1":"part-b-gen-1","2":"part-b-gen-2"}}
MATERIAL_23={"generation":3,"generations":{"2":"part-b-gen-2","3":"part-b-gen-3"}}
MATERIAL_ABSENT={"generation":4,"generations":{"2":"part-b-gen-2","3":"part-b-gen-3"}}
def b64(key): return base64.urlsafe_b64encode(key).decode().rstrip("=") if key else None
def current(p):
    c=p.current_key()
    return {"generation":c["generation"],"key":b64(c["key"])} if c else None
async def execute(inp):
    scenario=inp["scenario"]; material=MATERIAL_12
    async def reader(): return material
    provider=MessageKeyProvider(reader,PART_A,60_000)
    if scenario=="missing-material-not-ready": material=None
    if scenario=="current-generation-absent-not-ready": material=MATERIAL_ABSENT
    await provider.refresh()
    if scenario=="boot-refresh-ready-current-key": return {"ready":provider.ready(),"current":current(provider)}
    if scenario=="window-old-generation-openable": return {"ready":provider.ready(),"generation":1,"key":b64(provider.key_for_generation(1))}
    if scenario=="refresh-rotation-swaps-current":
        before=current(provider); material=MATERIAL_23; await provider.refresh()
        return {"before":before,"after":current(provider),"old_generation_key":b64(provider.key_for_generation(2))}
    if scenario=="missing-material-not-ready": return {"ready":provider.ready(),"current":current(provider),"key_for_generation":b64(provider.key_for_generation(2))}
    if scenario=="current-generation-absent-not-ready": return {"ready":provider.ready(),"current":current(provider)}
    if scenario=="unknown-generation-miss": return {"ready":provider.ready(),"generation":9,"key":b64(provider.key_for_generation(9))}
    raise RuntimeError("unknown scenario")
for line in sys.stdin:
    if not line.strip(): continue
    req=json.loads(line)
    try:
        if req.get("op")!="message-key-provider-run": raise RuntimeError("unknown op")
        out=asyncio.run(execute(req["input"]))
        resp={"id":req["id"],"ok":True,"output":{"k":"message-key-provider-outcome","v":out}}
    except Exception as e: resp={"id":req.get("id"),"ok":False,"error":str(e)}
    sys.stdout.write(json.dumps(resp)+"\n"); sys.stdout.flush()
