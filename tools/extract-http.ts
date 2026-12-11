/**
 * extract-http — M2.4: golden capture of the canonical entity CRUD HTTP
 * wire contract for boilerplate test_item, through the REAL chain in-process.
 *
 * M2.6 rework: ALL invocation machinery lives in ./http-fixture.ts — the ONE
 * shared path this extractor and the TS reference testee both use (if they
 * diverge, calibration fails — drift is condemned by construction). Each case
 * now also carries input.store — the persistence scenario the port must
 * arrange (same replayability class as M2.1/M2.3 §16.9).
 *
 * Singleton alignment is the load-bearing invariant: `@primebrick/sdk` and
 * `@primebrick/dal-pg` resolve to DIST from the boilerplate chain, so the
 * fixture module imports only dist instances. No server, no NATS, no PG.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { invokeHttp, type HttpInput } from "./http-fixture.ts";
import { FIXED_UUID } from "./sql-fixture.ts";

interface HttpCase extends HttpInput {
  id: string;
}

const ENTITY = "/api/v1/entities/test_item";
const writeBody = { entity: { name: "fixture-item", note: "a note", enabled: true, version: 1 } };
const createBody = { entity: { name: "fixture-item", note: "a note", enabled: true } };
const CASES: HttpCase[] = [
  { id: "meta/success", method: "GET", path: `${ENTITY}/meta`, user: "user", store: "fixture-rows" },
  { id: "list/success", method: "GET", path: `${ENTITY}/list`, user: "user", store: "fixture-rows" },
  { id: "list/unauthenticated", method: "GET", path: `${ENTITY}/list`, user: "none", store: "fixture-rows" },
  { id: "create/success", method: "POST", path: ENTITY, user: "admin", body: createBody, store: "fixture-rows" },
  { id: "create/validation-error-envelope", method: "POST", path: ENTITY, user: "admin", body: { entity: { name: "x" }, translations: { en: {} } }, store: "fixture-rows" },
  { id: "create/forbidden-rbac", method: "POST", path: ENTITY, user: "user", body: createBody, store: "fixture-rows" },
  { id: "get/success", method: "GET", path: `${ENTITY}/${FIXED_UUID}`, user: "user", store: "fixture-rows" },
  { id: "get/not-found", method: "GET", path: `${ENTITY}/${FIXED_UUID}`, user: "user", store: "empty" },
  { id: "update/success", method: "PUT", path: `${ENTITY}/${FIXED_UUID}`, user: "admin", body: writeBody, store: "fixture-rows" },
  { id: "delete/success", method: "DELETE", path: `${ENTITY}/${FIXED_UUID}?version=1`, user: "admin", store: "fixture-rows" },
  { id: "delete/not-found", method: "DELETE", path: `${ENTITY}/${FIXED_UUID}?version=1`, user: "admin", store: "empty" },
];

const outCases: unknown[] = [];
for (const c of CASES) {
  const { id, ...input } = c;
  const result = await invokeHttp(input);
  outCases.push({ id, input, response: result });
}

mkdirSync("golden/http", { recursive: true });
const golden = {
  surface: "http-crud",
  entity: "test_item",
  service: "boilerplate",
  version: 1,
  generated_by: "extract-http.ts — real chain in-process: fabricated req/res → makeEntityRouter (auth gateway-headers → RBAC → validation → TestItemsService over recording-backed repo) → RFC 7807; invocation machinery shared with the harness testee via tools/http-fixture.ts",
  invariants: [
    "no server, no NATS, no PG — transport is fabricated, persistence is recording-backed",
    "auth is gateway-resolved header deserialization: x-user-* fixture headers are the authenticated identity the BE would forward",
    "responder content-truthful per query shape: RETURNING→fixture row, count→1, SELECT→fixture row unless case store is empty",
    "responses materialize fixture rows only — no wall-clock or random input anywhere",
    "input.store is part of the contract input — a native port arranges its persistence in the declared state before invoking",
  ],
  cases: outCases,
};
const json = JSON.stringify(golden, (_k, v) => (typeof v === "bigint" ? { k: "bigint", v: v.toString() } : v), 2);
writeFileSync("golden/http/vectors.json", json + "\n");
console.log(`http extracted: cases=${outCases.length}`);
for (const c of outCases as { id: string; response: { status: number } }[]) {
  console.log(`  ${c.id} → ${c.response.status}`);
}
