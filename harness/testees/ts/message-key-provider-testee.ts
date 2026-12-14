/** message-key-provider TS testee — thin adapter over shared fixture. */
import * as readline from "node:readline";
const { executeKeyProviderScenario } = await import("../../../tools/message-key-provider-fixture.ts");
const rl=readline.createInterface({input:process.stdin});
for await(const line of rl){if(!line.trim())continue;const req=JSON.parse(line);let resp;try{if(req.op!=="message-key-provider-run")throw new Error(`unknown op ${req.op}`);resp={id:req.id,ok:true,output:{k:"message-key-provider-outcome",v:await executeKeyProviderScenario(req.input)}}}catch(e){resp={id:req.id,ok:false,error:String((e as Error).message??e)}}process.stdout.write(JSON.stringify(resp)+"\n")}
