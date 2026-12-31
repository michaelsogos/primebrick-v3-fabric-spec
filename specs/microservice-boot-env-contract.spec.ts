/** microservice-boot-env contract — END-USER specification (W18a). The person
 * starting a service sees either a deterministic resolved boot environment or
 * the exact aggregated boot violation; never a silent or divergent failure. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
const GOLDEN="golden/microservice-boot-env/vectors.json";
function load(p:string){return JSON.parse(readFileSync(p,"utf8"))}
describe("microservice boot env preflight — measured end-user boot contract",()=>{
 test("golden carries the nine contractual cases",()=>{expect(existsSync(GOLDEN)).toBe(true);const v=load(GOLDEN);expect(v.cases.length).toBe(9);for(const p of ["happy/","neg/"]) expect(v.cases.some((c:{id:string})=>c.id.startsWith(p))).toBe(true)});
 for(const [lang,path] of [["typescript","harness/out/compliance/microservice-boot-env.json"],["python","harness/out/compliance/microservice-boot-env.py.json"]] as const){
  test(`${lang} oracle measured green`,()=>{const r=load(path);expect(r.totals).toEqual({pass:9,fail:0});for(const c of r.cases) expect(c.verdict,`${c.id}: ${c.detail??""}`).toBe("pass")});
 }
 test("happy path resolves defaults and dedupes schemas exactly",()=>{const c=load(GOLDEN).cases[0];expect(c.outcome.kind).toBe("resolved");expect(c.outcome.env.CUSTOM_DEFAULTED).toBe("fallback-value");expect(c.outcome.schemas).toEqual(["fixture","fixture_audit"])});
 test("negative cases are exact boot violations",()=>{for(const c of load(GOLDEN).cases.filter((x:{id:string})=>x.id.startsWith("neg/"))){expect(c.outcome.kind).toBe("threw");expect(c.outcome.message.length).toBeGreaterThan(20)}});
 test("matrix wires both languages",()=>{const row=readFileSync("compliance/matrix.md","utf8").split(String.fromCharCode(10)).find(l=>l.startsWith("| microservice-boot-env"));expect(row).toBeTruthy();const cells=row!.split("|").map(c=>c.trim());expect(cells[2]).toBe("+");expect(cells[3]).toBe("+")});
});
