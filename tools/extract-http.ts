/**
 * extract-http — M2.4: golden capture of the canonical entity CRUD HTTP
 * wire contract for boilerplate test_item, through the REAL chain in-process:
 *   fabricated req/res → makeEntityRouter chain (auth → RBAC → validation →
 *   REAL TestItemsService/DomainService over recording-backed repo) → RFC 7807
 *
 * Singleton alignment is the load-bearing invariant: `@primebrick/sdk` and
 * `@primebrick/dal-pg` resolve to DIST from the boilerplate chain (empirically
 * verified — the `development` export condition is not applied by bun here),
 * so every sdk/dal import in this file is the same dist module instance the
 * chain uses. Importing src would fork the auth-config cache, the ALS session
 * and the Dal singleton — the extraction would silently test a parallel world.
 *
 * No server, no NATS, no PG: requests are fabricated IncomingMessage-shaped
 * Readables, responses are captured by a ServerResponse-shaped stub, and the
 * Repository backing getDal()'s entityService is replaced through the governed
 * `repoDecorator` seam with a recording-backed one whose canned responses are
 * content-truthful per query shape (count vs rows vs empty).
 */
import "./http-recording-pool.ts";
import { responderState } from "./http-recording-pool.ts";
import { writeFileSync, mkdirSync } from "node:fs";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getDal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/index.js";
import { makeEntityRouter } from "../../primebrick-v3-sdk/dist/http/entity-router.js";
import { mapDalError } from "../../primebrick-v3-sdk/dist/errors/dal-error-mapper.js";
import { extJsonStringify } from "../../primebrick-v3-sdk/dist/json/ext-json.js";
import { boilerplateEntityDecls } from "../../primebrick-us-v3/boilerplate/src/controllers/http/entities-route.ts";
import { fixtureRow, FIXED_UUID } from "./sql-fixture.ts";

// ── auth fixture — gateway-resolved mode reads only config.gateway.headers ──
initAuthConfig({
  load: async () => ({
    mode: "gateway",
    roles_path: "roles",
    oidc: {},
    gateway: { headers: {} },
    enable_email_verification_check: false,
    enable_webauthn: false,
    passkey_required: false,
    enable_mfa: false,
  }),
} as never);
await loadAuthConfig();

// ── dal singleton — every pool is recording-backed at the driver seam, so the
// real DomainService/entityService internals execute over the recording patch
// no matter which repository they construct. The pool never dials out.
getDal({
  connectionString: "postgresql://fixture:fixture@127.0.0.1:1/fixture",
  schemas: ["boilerplate"],
} as never);

// ── fabricated transport — the sdk-test pattern, no server ─────────────────
function fabricateReq(method: string, headers: Record<string, string>, bodyText?: string): IncomingMessage {
  const r = new Readable({ read() {} }) as unknown as IncomingMessage;
  r.method = method;
  r.headers = { "content-type": "application/json", ...headers };
  if (bodyText !== undefined) r.push(bodyText);
  r.push(null);
  return r;
}

interface Captured { status: number; headers: Record<string, string>; bodyText: string }

function fabricateRes(): { res: ServerResponse; out: Captured } {
  const out: Captured = { status: 0, headers: {}, bodyText: "" };
  const res = {
    writeHead(code: number) { out.status = code; (res as never as { statusCode: number }).statusCode = code; return res; },
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = String(v); },
    getHeader() { return undefined; },
    end(b?: string) { if (b) out.bodyText += b; (res as never as { writableEnded: boolean }).writableEnded = true; return res; },
    write(b?: string) { if (b) out.bodyText += b; return true; },
    writableEnded: false,
    statusCode: 0,
  } as unknown as ServerResponse;
  return { res, out };
}

// ── user profiles — RBAC is part of the wire contract ───────────────────────
function userHeaders(profile: string): Record<string, string> {
  if (profile === "none") return {};
  const admin = profile === "admin";
  return {
    "x-user-id": admin ? "018e4f2a-0000-7000-8000-0000000000ad" : "018e4f2a-0000-7000-8000-0000000000us",
    "x-user-email": admin ? "admin@fixture.example" : "user@fixture.example",
    "x-user-name": admin ? "Fixture Admin" : "Fixture User",
    "x-user-roles": admin ? "admin" : "user",
    "x-user-idp-code": "fixture-idp",
    "x-user-permissions": "",
    "x-user-is-admin": String(admin),
    "x-user-is-system": "false",
  };
}

// ── case corpus — per-shape, never exhaustive-permutational ─────────────────
interface HttpCase {
  id: string;
  method: string;
  path: string;
  user: string;
  body?: unknown;
  mode?: "happy" | "empty-reads";
}
const ENTITY = "/api/v1/entities/test_item";
const writeBody = { entity: { name: "fixture-item", note: "a note", enabled: true, version: 1 } };
const createBody = { entity: { name: "fixture-item", note: "a note", enabled: true } };
const CASES: HttpCase[] = [
  { id: "meta/success", method: "GET", path: `${ENTITY}/meta`, user: "user" },
  { id: "list/success", method: "GET", path: `${ENTITY}/list`, user: "user" },
  { id: "list/unauthenticated", method: "GET", path: `${ENTITY}/list`, user: "none" },
  { id: "create/success", method: "POST", path: ENTITY, user: "admin", body: createBody },
  { id: "create/validation-error-envelope", method: "POST", path: ENTITY, user: "admin", body: { entity: { name: "x" }, translations: { en: {} } } },
  { id: "create/forbidden-rbac", method: "POST", path: ENTITY, user: "user", body: createBody },
  { id: "get/success", method: "GET", path: `${ENTITY}/${FIXED_UUID}`, user: "user" },
  { id: "get/not-found", method: "GET", path: `${ENTITY}/${FIXED_UUID}`, user: "user", mode: "empty-reads" },
  { id: "update/success", method: "PUT", path: `${ENTITY}/${FIXED_UUID}`, user: "admin", body: writeBody },
  { id: "delete/success", method: "DELETE", path: `${ENTITY}/${FIXED_UUID}?version=1`, user: "admin" },
  { id: "delete/not-found", method: "DELETE", path: `${ENTITY}/${FIXED_UUID}?version=1`, user: "admin", mode: "empty-reads" },
];

// ── driver ──────────────────────────────────────────────────────────────────
const decl = boilerplateEntityDecls.find((d) => d.entityName === "test_item");
if (!decl) throw new Error("test_item decl missing — boilerplate drifted");
const handler = makeEntityRouter(decl as never) as (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;

const outCases: unknown[] = [];
for (const c of CASES) {
  responderState.mode = c.mode ?? "happy";
  const bodyText = c.body !== undefined ? JSON.stringify(c.body) : undefined;
  const req = fabricateReq(c.method, userHeaders(c.user), bodyText);
  const { res, out } = fabricateRes();
  const url = new URL(`http://fixture${c.path}`);
  try {
    const matched = await handler(req, res, url);
    if (!matched) throw new Error(`${c.id}: route not matched — router drifted`);
  } catch (err) {
    // The RPC router rethrows DAL errors by design — the RFC 7807 mapping
    // lives one layer up, in createHttpServer's boundary. Extraction is
    // server-less, so the driver applies the SAME boundary logic with the
    // SAME shared mapper the server uses (imported, never reimplemented).
    const mapped = mapDalError(err, c.path) as { status: number; body: unknown } | null;
    if (!mapped) throw err; // unmapped unexpected error — loud, never swallowed
    out.status = mapped.status;
    out.bodyText = extJsonStringify(mapped.body);
  }
  let body: unknown = out.bodyText;
  try { body = JSON.parse(out.bodyText); } catch { /* raw text stays */ }
  outCases.push({
    id: c.id,
    input: {
      method: c.method,
      path: c.path,
      user: c.user,
      ...(c.body !== undefined ? { body: c.body } : {}),
    },
    response: { status: out.status, body },
  });
}

mkdirSync("golden/http", { recursive: true });
const golden = {
  surface: "http-crud",
  entity: "test_item",
  service: "boilerplate",
  version: 1,
  generated_by: "extract-http.ts — real chain in-process: fabricated req/res → makeEntityRouter (auth gateway-headers → RBAC → validation → TestItemsService over recording-backed repo) → RFC 7807",
  invariants: [
    "no server, no NATS, no PG — transport is fabricated, persistence is recording-backed",
    "auth is gateway-resolved header deserialization: x-user-* fixture headers are the authenticated identity the BE would forward",
    "responder content-truthful per query shape: RETURNING→fixture row, count→1, SELECT→fixture row unless case mode empty-reads",
    "responses materialize fixture rows only — no wall-clock or random input anywhere",
  ],
  cases: outCases,
};
const json = JSON.stringify(golden, (_k, v) => (typeof v === "bigint" ? { k: "bigint", v: v.toString() } : v), 2);
writeFileSync("golden/http/vectors.json", json + "\n");
console.log(`http extracted: cases=${outCases.length}`);
for (const c of outCases as { id: string; response: { status: number } }[]) {
  console.log(`  ${c.id} → ${c.response.status}`);
}
