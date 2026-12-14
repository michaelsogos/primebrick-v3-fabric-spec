/**
 * extract-route-mfa-stepup — regenerate golden/route-mfa-stepup/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeMfaScenario, type MfaScenarioInput } from "./route-mfa-stepup-fixture.js";
import { maskWriteVolatileDeep } from "./write-fixture.js";

interface CaseDef {
  id: string;
  input: MfaScenarioInput;
}

const FOO = { method: "DELETE", path: "/api/v1/ai/foo/00000000-0000-0000-0000-0000000000f1" };
const BAR = { method: "PUT", path: "/api/v1/ai/bar/00000000-0000-0000-0000-0000000000b2" };
const PERM_FOO = { present: true, permissions: ["ai.foo.delete.single"] };
const PERM_BAR = { present: true, permissions: ["ai.bar.update.single"] };
const TOK = "fixture-token-aaa";

const CASES: CaseDef[] = [
  { id: "happy/valid-token-action-authorized", input: { op_kind: "http_probe", probe: FOO, identity: PERM_FOO, token: TOK, consume_outcome: { kind: "ok-self" } } },
  { id: "deny/missing-token-403-exact", input: { op_kind: "http_probe", probe: FOO, identity: PERM_FOO, consume_outcome: { kind: "ok-self" } } },
  { id: "deny/consume-reject-code-propagated", input: { op_kind: "http_probe", probe: FOO, identity: PERM_FOO, token: TOK, consume_outcome: { kind: "reject", code: "MFA_TOKEN_EXPIRED" } } },
  { id: "deny/user-mismatch-token", input: { op_kind: "http_probe", probe: FOO, identity: PERM_FOO, token: TOK, consume_outcome: { kind: "ok-other" } } },
  { id: "deny/consume-unavailable-503", input: { op_kind: "http_probe", probe: FOO, identity: PERM_FOO, token: TOK, consume_outcome: { kind: "throw" } } },
  { id: "chain/missing-identity-401-before-mfa", input: { op_kind: "http_probe", probe: FOO, identity: { present: false }, consume_outcome: { kind: "ok-self" } } },
  { id: "chain/rbac-denied-before-mfa", input: { op_kind: "http_probe", probe: FOO, identity: { present: true, permissions: [] }, token: TOK, consume_outcome: { kind: "ok-self" } } },
  { id: "chain/mfa-after-rbac-pass", input: { op_kind: "http_probe", probe: BAR, identity: PERM_BAR, consume_outcome: { kind: "ok-self" } } },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeMfaScenario(def.input);
    // golden carries the MASKED outcome — positional volatile substitution is
    // contract (the runner masks the testee side with the identical rule).
    cases.push({ id: def.id, input: def.input, outcome: maskWriteVolatileDeep(outcome) });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/route-mfa-stepup", { recursive: true });
  writeFileSync(
    "golden/route-mfa-stepup/vectors.json",
    JSON.stringify({ surface: "route-mfa-stepup", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
