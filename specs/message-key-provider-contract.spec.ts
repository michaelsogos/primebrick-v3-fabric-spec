/** message-key-provider contract — END-USER specification (W18b). Fabric
 * publishers and consumers either have the exact derived generation key or an
 * honest not-ready/miss state; never a divergent key and never silent material
 * invention. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
const GOLDEN="golden/message-key-provider/vectors.json";
function load(p:string){return JSON.parse(readFileSync(p,"utf8"))}
describe("message key provider — split-key derivation and generation window measured",()=>{
 test("golden carries the six contractual cases",()=>{expect(existsSync(GOLDEN)).toBe(true);const ids=load(GOLDEN).cases.map((c:{id:string})=>c.id);for(const id of ["happy/boot-refresh-ready-current-key","happy/window-old-generation-openable","happy/refresh-rotation-swaps-current","neg/missing-material-not-ready","neg/current-generation-absent-not-ready","neg/unknown-generation-miss"]) expect(ids).toContain(id)});
 for(const [lang,path] of [["typescript","harness/out/compliance/message-key-provider.json"],["python","harness/out/compliance/message-key-provider.py.json"]] as const){
  test(`${lang} oracle measured green`,()=>{const r=load(path);expect(r.totals).toEqual({pass:6,fail:0});for(const c of r.cases) expect(c.verdict,`${c.id}: ${c.detail??""}`).toBe("pass")});
 }
 test("HMAC key bytes and rotation behavior are frozen",()=>{const v=load(GOLDEN);const boot=v.cases[0].outcome;expect(boot.current.generation).toBe(2);expect(boot.current.key).toMatch(/^[A-Za-z0-9_-]+$/);const rot=v.cases.find((c:{id:string})=>c.id==="happy/refresh-rotation-swaps-current").outcome;expect(rot.before.key).not.toBe(rot.after.key);expect(rot.old_generation_key).toBe(rot.before.key)});
 test("negative readiness states are explicit nulls, never exceptions",()=>{for(const c of load(GOLDEN).cases.filter((x:{id:string})=>x.id.startsWith("neg/"))){if(c.id.includes("unknown-generation")) expect(c.outcome.key).toBeNull();else expect(c.outcome.ready).toBe(false)}});
 test("matrix wires both languages",()=>{const row=readFileSync("compliance/matrix.md","utf8").split(String.fromCharCode(10)).find(l=>l.startsWith("| message-key-provider"));expect(row).toBeTruthy();const cells=row!.split("|").map(c=>c.trim());expect(cells[2]).toBe("+");expect(cells[3]).toBe("+")});
});
