/**
 * meta-testee (TS reference) — thin stdin/stdout adapter over the REAL
 * meta assembly chain. Per testee-protocol.md meta-serve op: resolve the
 * production entity declaration through makeEntityRouter, report the served
 * entityMeta object — never judge, never alter a byte (comparison lives
 * runner-side).
 */
import * as readline from "node:readline";
import { makeEntityRouter, type EntityMetaCarrier } from "../../../../primebrick-v3-sdk/src/http/entity-router.ts";
import { boilerplateEntityDecls } from "../../../../primebrick-us-v3/boilerplate/src/controllers/http/entities-route.ts";

interface Req {
  id: string;
  op: "meta-serve";
  input: { entity: string };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "meta-serve") throw new Error(`unknown op ${req.op}`);
    const decl = boilerplateEntityDecls.find((d) => d.entityName === req.input.entity);
    if (!decl) throw new Error(`unknown entity ${req.input.entity}`);
    const handler = makeEntityRouter(decl as never) as EntityMetaCarrier;
    resp = { id: req.id, ok: true, output: { k: "entity-meta", v: handler.entityMeta } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
