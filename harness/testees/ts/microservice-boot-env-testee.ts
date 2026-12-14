/** microservice-boot-env TS testee — thin adapter over shared fixture. */
import * as readline from "node:readline";
const { executeBootEnvScenario } = await import("../../../tools/boot-env-fixture.ts");
const rl=readline.createInterface({input:process.stdin});
for await(const line of rl){if(!line.trim())continue;const req=JSON.parse(line);let resp;try{if(req.op!=="microservice-boot-env-run")throw new Error(`unknown op ${req.op}`);resp={id:req.id,ok:true,output:{k:"microservice-boot-env-outcome",v:await executeBootEnvScenario(req.input)}}}catch(e){resp={id:req.id,ok:false,error:String((e as Error).message??e)}}process.stdout.write(JSON.stringify(resp)+"\n")}
