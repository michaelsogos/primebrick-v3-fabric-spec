/** secret-vault-reader TS testee — thin adapter over shared fixture. */
import * as readline from "node:readline";
const { executeVaultReaderScenario } = await import("../../../tools/secret-vault-reader-fixture.ts");
const rl=readline.createInterface({input:process.stdin});
for await(const line of rl){if(!line.trim())continue;const req=JSON.parse(line);let resp;try{if(req.op!=="secret-vault-reader-run")throw new Error(`unknown op ${req.op}`);resp={id:req.id,ok:true,output:{k:"secret-vault-reader-outcome",v:await executeVaultReaderScenario(req.input)}}}catch(e){resp={id:req.id,ok:false,error:String((e as Error).message??e)}}process.stdout.write(JSON.stringify(resp)+"\n")}
