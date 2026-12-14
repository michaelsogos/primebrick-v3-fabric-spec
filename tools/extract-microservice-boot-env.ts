/** extract-microservice-boot-env — regenerate golden from TS reference. */
import { mkdirSync, writeFileSync } from "node:fs";
import { executeBootEnvScenario, type BootEnvInput } from "./boot-env-fixture.js";
const valid="postgres://u:p@localhost:5432/db";
const CASES:{id:string;input:BootEnvInput}[]=[
 {id:"happy/postgres-url-and-env-defaults",input:{database_url:valid,custom_required:"yes",schemas:["fixture","fixture_audit","fixture"]}},
 {id:"happy/pg-keyword-connstring",input:{database_url:"host=localhost dbname=db user=u",custom_required:"yes",schemas:["fixture"]}},
 {id:"neg/missing-database-url",input:{custom_required:"yes",schemas:["fixture"]}},
 {id:"neg/database-schema-reserved-env",input:{database_url:valid,custom_required:"yes",schemas:["fixture"],process_extra:{DATABASE_SCHEMA:"fixture"}}},
 {id:"neg/dotenv-extra-key",input:{database_url:valid,custom_required:"yes",schemas:["fixture"],dotenv:"DATABASE_URL=postgres://u:p@localhost:5432/db\nEXTRA_KEY=x\n"}},
 {id:"neg/invalid-database-url",input:{database_url:"not-a-url",custom_required:"yes",schemas:["fixture"]}},
 {id:"neg/missing-required-custom-env",input:{database_url:valid,schemas:["fixture"]}},
 {id:"neg/empty-schema-list",input:{database_url:valid,custom_required:"yes",schemas:[]}},
 {id:"neg/malformed-schema-list",input:{database_url:valid,custom_required:"yes",schemas:["Fixture"]}},
];
const cases=[]; for(const def of CASES){cases.push({id:def.id,input:def.input,outcome:await executeBootEnvScenario(def.input)});console.log(`extracted ${def.id}`)}
mkdirSync("golden/microservice-boot-env",{recursive:true});
writeFileSync("golden/microservice-boot-env/vectors.json",JSON.stringify({surface:"microservice-boot-env",version:1,cases},null,2)+"\n");
console.log(`golden written: ${cases.length} cases`);
