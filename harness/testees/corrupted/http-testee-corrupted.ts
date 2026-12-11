/**
 * http-testee-corrupted — the honest wrong port: a naive hand-written CRUD
 * responder of the kind a hurried porter produces. 200 for create (no 201),
 * RFC7807 without the primebrick internal_code, unknown fields silently
 * accepted, no version enforcement on update/delete. It answers ok:true with
 * plausible-looking responses — the harness must condemn it with drift
 * evidence, never a crash.
 */
import * as readline from "node:readline";

interface Req {
  id: string;
  op: "http-serve";
  input: { method: string; path: string; user: string; body?: { entity?: Record<string, unknown> }; store?: string };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "http-serve") throw new Error(`unknown op ${req.op}`);
    const { method, path, user, body } = req.input;
    let status = 200;
    let outBody: unknown = {};
    if (user === "none") {
      status = 401;
      outBody = { type: "about:blank", title: "Unauthorized", status: 401 }; // naive: no internal_code
    } else if (method === "POST") {
      status = 200; // naive: porter never read the 201 contract
      outBody = { entity: { uuid: "018e4f2a-1234-7000-8000-000000000042", ...(body?.entity ?? {}) } };
    } else if (method === "GET" && path.endsWith("/list")) {
      outBody = { rows: [], page: 1, page_size: 25, total: 0 }; // naive: empty regardless of store state
    } else if (method === "GET" && path.endsWith("/meta")) {
      outBody = { entity: "test_item" }; // naive: skeletal hand-written meta
    } else if (method === "GET") {
      outBody = { entity: { uuid: path.split("/").pop() } };
    } else if (method === "PUT") {
      outBody = { entity: { ...(body?.entity ?? {}) } }; // naive: echoes input, no version guard
    } else if (method === "DELETE") {
      outBody = { entity: { uuid: path.split("/").pop()?.split("?")[0] } }; // naive: no version requirement
    }
    resp = { id: req.id, ok: true, output: { k: "http-response", v: { status, body: outBody } } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
