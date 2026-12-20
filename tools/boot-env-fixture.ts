/** boot-env-fixture — shared execution path for microservice boot preflight. */
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertDbEnv, assertValidSchemaList } from "../../primebrick-v3-sdk/dist/env/db-env.js";
import { requireEnv } from "../../primebrick-v3-sdk/dist/env/env-validator.js";

export interface BootEnvInput {
  database_url?: string;
  dotenv?: string;
  process_extra?: Record<string,string>;
  custom_required?: string;
  schemas: string[];
}
const ENV_SCHEMA = {
  CUSTOM_REQUIRED: { required: true, description: "fixture required value" },
  CUSTOM_DEFAULTED: { required: false, default: "fallback-value" },
};
export async function executeBootEnvScenario(input: BootEnvInput): Promise<unknown> {
  const reserved = Object.keys(process.env).filter((k)=>/^(DATABASE_|DB_|CUSTOM_)/.test(k));
  const saved = new Map(reserved.map((k)=>[k,process.env[k]]));
  for (const k of reserved) delete process.env[k];
  const cwd = mkdtempSync(join(tmpdir(),"boot-env-fixture-"));
  try {
    if (input.database_url !== undefined) process.env.DATABASE_URL=input.database_url;
    if (input.custom_required !== undefined) process.env.CUSTOM_REQUIRED=input.custom_required;
    for (const [k,v] of Object.entries(input.process_extra??{})) process.env[k]=v;
    if (input.dotenv !== undefined) writeFileSync(join(cwd,".env"),input.dotenv);
    try {
      const db=await assertDbEnv(cwd);
      const env=requireEnv(ENV_SCHEMA);
      const schemas=assertValidSchemaList(input.schemas);
      return {kind:"resolved",database_url:db.url,env,schemas};
    } catch(e) { return {kind:"threw",error_name:(e as Error).name,message:(e as Error).message}; }
  } finally {
    for (const k of Object.keys(process.env).filter((k)=>/^(DATABASE_|DB_|CUSTOM_)/.test(k))) delete process.env[k];
    for (const [k,v] of saved) if(v!==undefined) process.env[k]=v;
    rmSync(cwd,{recursive:true,force:true});
  }
}
