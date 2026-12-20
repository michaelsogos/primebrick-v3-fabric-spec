/**
 * extract-http-server-boot — golden extraction of the http-server boot
 * behavioral contract from the TypeScript reference implementation.
 * Real server, real HTTP on loopback fixture sockets. Never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { maskWriteVolatileDeep } from "./write-fixture.ts";
import { executeHttpScenario, type HttpScenarioInput } from "./http-server-boot-fixture.ts";

const probe = (server: HttpScenarioInput["server"], request: HttpScenarioInput["request"]): HttpScenarioInput => ({
  op_kind: "http_probe",
  server,
  request,
});

const GARBAGE_SIGNATURE_HEADERS = {
  "x-pb-service": "fixture-service",
  "x-pb-keygen": "1",
  "x-pb-timestamp": "1700000000000",
  "x-pb-nonce": "fixture-nonce",
  "x-pb-signature": "FIXTURE-FAKE-garbage-signature",
};

const CATALOG: Array<{ id: string; input: HttpScenarioInput }> = [
  {
    id: "health/no-checks-basic-200",
    // provenance enforce on purpose: /health is public BY CONSTRUCTION even
    // under the strictest gate — the exemption is measured, never assumed.
    input: probe({ health: "none", provenance: "enforce" }, { method: "GET", path: "/health" }),
  },
  {
    id: "health/with-checks-ok-200",
    input: probe({ health: "ok", provenance: "off" }, { method: "GET", path: "/health" }),
  },
  {
    id: "health/failing-check-503-error-captured",
    input: probe({ health: "failing", provenance: "off" }, { method: "GET", path: "/health" }),
  },
  {
    id: "provenance/enforce-no-signature-401",
    input: probe({ provenance: "enforce", route_handler: "echo" }, { method: "GET", path: "/api/v1/entities/customer" }),
  },
  {
    id: "provenance/cleartext-xuser-injection-401",
    // verify-if-present: plain public traffic passes, but cleartext identity
    // headers without a valid signature are an injection attempt BY
    // CONSTRUCTION — rejected in every mode.
    input: probe(
      { provenance: "verify-if-present", route_handler: "echo" },
      { method: "GET", path: "/api/v1/entities/customer", headers: { "x-user-id": "attacker-controlled" } },
    ),
  },
  {
    id: "provenance/verify-if-present-plain-passes",
    input: probe({ provenance: "verify-if-present", route_handler: "echo" }, { method: "GET", path: "/api/v1/public-thing" }),
  },
  {
    id: "provenance/invalid-signature-401",
    input: probe(
      { provenance: "enforce", route_handler: "echo" },
      { method: "GET", path: "/api/v1/entities/customer", headers: GARBAGE_SIGNATURE_HEADERS },
    ),
  },
  {
    id: "provenance/exempt-path-bypass",
    input: probe(
      { provenance: "enforce", exempt_paths: ["^/webhook"], route_handler: "echo" },
      { method: "POST", path: "/webhook/incoming" },
    ),
  },
  {
    id: "routing/no-match-404-exact-shape",
    input: probe({ provenance: "off" }, { method: "GET", path: "/nowhere/at/all" }),
  },
  {
    id: "error/handler-crash-500",
    input: probe({ provenance: "off", route_handler: "crash" }, { method: "GET", path: "/api/v1/entities/customer" }),
  },
  {
    id: "error/auth-error-passthrough",
    input: probe({ provenance: "off", route_handler: "auth-crash" }, { method: "GET", path: "/api/v1/entities/customer" }),
  },
];

const cases = [];
for (const c of CATALOG) {
  const outcome = maskWriteVolatileDeep(await executeHttpScenario(c.input));
  cases.push({ id: c.id, input: c.input, outcome });
  console.log(`extracted ${c.id}`);
}

mkdirSync("golden/http-server-boot", { recursive: true });
writeFileSync(
  "golden/http-server-boot/vectors.json",
  JSON.stringify(
    {
      surface: "http-server-boot",
      version: 1,
      generated_by: "tools/extract-http-server-boot.ts — real createHttpServer on loopback fixture sockets, real HTTP probes, never hand-edited",
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`golden/http-server-boot/vectors.json — ${cases.length} cases`);
process.exit(0);
