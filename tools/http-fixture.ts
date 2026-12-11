/**
 * http-fixture — the ONE shared invocation path for HTTP wire capture.
 * Used by BOTH the golden extractor (tools/extract-http.ts) and the TS
 * reference testee (harness/testees/ts/http-testee.ts): if the two paths
 * diverge, calibration fails — drift is condemned by construction.
 *
 * Native-language ports never read this file: they reimplement the chain
 * contract documented in harness/testee-protocol.md (http-serve op).
 *
 * Singleton alignment is load-bearing (M2.4 lesson): every sdk/dal import
 * here is the DIST instance the production chain uses. The pg driver seam
 * (./http-recording-pool.ts) must be patched before any dal/sdk evaluation
 * — import order is evaluation order.
 */
import "./http-recording-pool.ts";
import { responderState } from "./http-recording-pool.ts";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getDal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/index.js";
import { makeEntityRouter } from "../../primebrick-v3-sdk/dist/http/entity-router.js";
import { mapDalError } from "../../primebrick-v3-sdk/dist/errors/dal-error-mapper.js";
import { extJsonStringify } from "../../primebrick-v3-sdk/dist/json/ext-json.js";
import { boilerplateEntityDecls } from "../../primebrick-us-v3/boilerplate/src/controllers/http/entities-route.ts";

let booted: Promise<unknown> | null = null;

/** Idempotent fixture bootstrap — auth config + recording-backed dal singleton. */
export function bootHttpFixture(): Promise<unknown> {
  return (booted ??= (async () => {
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
    getDal({
      connectionString: "postgresql://fixture:fixture@127.0.0.1:1/fixture",
      schemas: ["boilerplate"],
    } as never);
  })());
}

// ── fabricated transport — the sdk-test pattern, no server ─────────────────
function fabricateReq(method: string, headers: Record<string, string>, bodyText?: string): IncomingMessage {
  const r = new Readable({ read() {} }) as unknown as IncomingMessage;
  r.method = method;
  r.headers = { "content-type": "application/json", ...headers };
  if (bodyText !== undefined) r.push(bodyText);
  r.push(null);
  return r;
}

function fabricateRes(): { res: ServerResponse; out: { status: number; bodyText: string } } {
  const out = { status: 0, bodyText: "" };
  const res = {
    writeHead(code: number) { out.status = code; (res as never as { statusCode: number }).statusCode = code; return res; },
    setHeader() { return res; },
    getHeader() { return undefined; },
    end(b?: string) { if (b) out.bodyText += b; (res as never as { writableEnded: boolean }).writableEnded = true; return res; },
    write(b?: string) { if (b) out.bodyText += b; return true; },
    writableEnded: false,
    statusCode: 0,
  } as unknown as ServerResponse;
  return { res, out };
}

// ── user profiles — RBAC is part of the wire contract ───────────────────────
export function userHeaders(profile: string): Record<string, string> {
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

export interface HttpInput {
  method: string;
  path: string;
  user: string;
  body?: unknown;
  /** persistence scenario — "fixture-rows" (the fixture row exists) or
   *  "empty" (the store is empty). Part of the contract input: a native
   *  port arranges its recording/store accordingly. */
  store?: string;
}

export interface HttpResult {
  status: number;
  body: unknown;
}

let cachedHandler: ((req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>) | null = null;

async function chainHandler() {
  if (cachedHandler) return cachedHandler;
  await bootHttpFixture();
  const decl = boilerplateEntityDecls.find((d) => d.entityName === "test_item");
  if (!decl) throw new Error("test_item decl missing — boilerplate drifted");
  cachedHandler = makeEntityRouter(decl as never) as never;
  return cachedHandler;
}

/**
 * invokeHttp — execute ONE wire request through the real chain exactly as
 * the extraction does: fabricated transport, gateway-headers identity,
 * recording-backed persistence in the declared store state, the real
 * mapDalError server boundary for DAL errors. Returns the wire result.
 */
export async function invokeHttp(input: HttpInput): Promise<HttpResult> {
  const handler = await chainHandler();
  responderState.mode = input.store === "empty" ? "empty-reads" : "happy";
  const bodyText = input.body !== undefined ? JSON.stringify(input.body) : undefined;
  const req = fabricateReq(input.method, userHeaders(input.user), bodyText);
  const { res, out } = fabricateRes();
  const url = new URL(`http://fixture${input.path}`);
  try {
    const matched = await handler(req, res, url);
    if (!matched) throw new Error(`route not matched: ${input.method} ${input.path}`);
  } catch (err) {
    // the RPC router rethrows DAL errors by design — the RFC 7807 mapping
    // lives one layer up in createHttpServer's boundary. Server-less
    // invocation applies the SAME boundary logic with the SAME shared
    // mapper the server uses (imported, never reimplemented).
    const mapped = mapDalError(err, input.path) as { status: number; body: unknown } | null;
    if (!mapped) throw err;
    out.status = mapped.status;
    out.bodyText = extJsonStringify(mapped.body);
  }
  let body: unknown = out.bodyText;
  try { body = JSON.parse(out.bodyText); } catch { /* raw text stays */ }
  return { status: out.status, body };
}
