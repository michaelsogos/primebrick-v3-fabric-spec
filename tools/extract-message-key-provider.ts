/** extract-message-key-provider — regenerate golden from TS reference. */
import { mkdirSync, writeFileSync } from "node:fs";
import { executeKeyProviderScenario } from "./message-key-provider-fixture.js";
const IDS=["boot-refresh-ready-current-key","window-old-generation-openable","refresh-rotation-swaps-current","missing-material-not-ready","current-generation-absent-not-ready","unknown-generation-miss"];
const cases=[];
for(const scenario of IDS){const input={scenario};cases.push({id:(scenario.startsWith("missing")||scenario.startsWith("current-generation")||scenario.startsWith("unknown")?"neg/":"happy/")+scenario,input,outcome:await executeKeyProviderScenario(input)});console.log(`extracted ${scenario}`)}
mkdirSync("golden/message-key-provider",{recursive:true});
writeFileSync("golden/message-key-provider/vectors.json",JSON.stringify({surface:"message-key-provider",version:1,cases},null,2)+"\n");
console.log(`golden written: ${cases.length} cases`);
