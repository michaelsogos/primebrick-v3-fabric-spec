/** secret-vault-reader contract — END-USER specification (W18c). A consumer
 * service booting against PG either reads the exact live key window or an
 * honest null — never an exception, never cross-ref leakage, never SQL
 * injection through the schema identifier. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
const GOLDEN="golden/secret-vault-reader/vectors.json";
function load(p:string){return JSON.parse(readFileSync(p,"utf8"))}
describe("secret vault reader — direct-DAL window read measured on live PG",()=>{
 test("golden carries the six contractual cases",()=>{expect(existsSync(GOLDEN)).toBe(true);const ids=load(GOLDEN).cases.map((c:{id:string})=>c.id);for(const id of ["happy/read-window-two-generations","happy/read-single-generation","happy/reader-feeds-message-key-provider","neg/empty-vault-returns-null","neg/unknown-ref-returns-null","construction/invalid-schema-throws"]) expect(ids).toContain(id)});
 for(const [lang,path] of [["typescript","harness/out/compliance/secret-vault-reader.json"],["python","harness/out/compliance/secret-vault-reader.py.json"]] as const){
  test(`${lang} oracle measured green`,()=>{const r=load(path);expect(r.totals).toEqual({pass:6,fail:0});for(const c of r.cases) expect(c.verdict,`${c.id}: ${c.detail??""}`).toBe("pass")});
 }
 test("window shape: max generation first even under inverse insertion order",()=>{const v=load(GOLDEN);const two=v.cases.find((c:{id:string})=>c.id==="happy/read-window-two-generations").outcome.outcome;expect(two.generation).toBe(2);expect(Object.keys(two.generations).sort()).toEqual(["1","2"]);expect(two.generations["1"]).toContain("FIXTURE-FAKE")});
 test("boot wiring: reader feeds provider to ready with exact derived key",()=>{const v=load(GOLDEN);const wire=v.cases.find((c:{id:string})=>c.id==="happy/reader-feeds-message-key-provider").outcome;expect(wire.ready).toBe(true);expect(wire.generation).toBe(2);expect(wire.key).toMatch(/^[A-Za-z0-9_-]+$/)});
 test("negative states are explicit null, schema rejection exact",()=>{const v=load(GOLDEN);for(const id of ["neg/empty-vault-returns-null","neg/unknown-ref-returns-null"]){expect(v.cases.find((c:{id:string})=>c.id===id).outcome.outcome).toBeNull()}const bad=v.cases.find((c:{id:string})=>c.id==="construction/invalid-schema-throws").outcome;expect(bad.threw).toBe(true);expect(bad.error_message).toBe('SECRET_VAULT_SCHEMA_INVALID: "bad;drop" is not a safe SQL identifier')});
 test("matrix wires both languages",()=>{const row=readFileSync("compliance/matrix.md","utf8").split(String.fromCharCode(10)).find(l=>l.startsWith("| secret-vault-reader"));expect(row).toBeTruthy();const cells=row!.split("|").map(c=>c.trim());expect(cells[2]).toBe("+");expect(cells[3]).toBe("+")});
});
