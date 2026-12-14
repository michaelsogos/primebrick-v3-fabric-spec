/** extract-secret-vault-reader — regenerate golden from TS reference on live PG. */
import { mkdirSync, writeFileSync } from "node:fs";
import { executeVaultReaderScenario } from "./secret-vault-reader-fixture.js";
const CASES:[string,string][]=[
 ["happy","read-window-two-generations"],
 ["happy","read-single-generation"],
 ["happy","reader-feeds-message-key-provider"],
 ["neg","empty-vault-returns-null"],
 ["neg","unknown-ref-returns-null"],
 ["construction","invalid-schema-throws"],
];
const cases=[];
for(const [cat,scenario] of CASES){const input={scenario};cases.push({id:`${cat}/${scenario}`,input,outcome:await executeVaultReaderScenario(input)});console.log(`extracted ${scenario}`)}
mkdirSync("golden/secret-vault-reader",{recursive:true});
writeFileSync("golden/secret-vault-reader/vectors.json",JSON.stringify({surface:"secret-vault-reader",version:1,cases},null,2)+"\n");
console.log(`golden written: ${cases.length} cases`);
