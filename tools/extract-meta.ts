/**
 * extract-meta — M1.3: golden capture of the served /meta object for
 * boilerplate test_item, through the REAL assembly chain:
 *   boilerplateEntityDecls[0] → makeEntityRouter → entityMeta sidecar
 * The served object is construction-time constant and auth-invariant
 * (sdk entity-router.ts — the meta route handler closes over no request),
 * so in-process capture is faithful by construction, not by convenience.
 * Wire serialization is contracted separately (golden/ext-json); auth
 * gating is conformance-harness territory, not golden bytes.
 */
import { writeFileSync } from "node:fs";
import { makeEntityRouter, type EntityMetaCarrier } from "../../primebrick-v3-sdk/src/http/entity-router.ts";
import { boilerplateEntityDecls } from "../../primebrick-us-v3/boilerplate/src/controllers/http/entities-route.ts";

const decl = boilerplateEntityDecls.find((d) => d.entityName === "test_item");
if (!decl) throw new Error("test_item decl missing — boilerplate drifted");

const handler = makeEntityRouter(decl as never) as EntityMetaCarrier;
if (!handler.entityMeta) throw new Error("entityMeta sidecar missing — sdk seam broken");

const out = {
  surface: "entity-meta",
  entity: "test_item",
  service: "boilerplate",
  version: 1,
  generated_by: "extract-meta.ts — real chain: boilerplateEntityDecls → makeEntityRouter → entityMeta sidecar (auth-invariant by construction)",
  generated_at: new Date().toISOString(),
  invariants: [
    "response body is constant across authenticated users (handler takes no request)",
    "actions derived from registered ops only — never declared",
    "custom entity_op chrome: none declared for test_item at capture time",
  ],
  meta: handler.entityMeta,
};

// bigint-safe: construction-time objects should carry none — fail loud if drift
const json = JSON.stringify(
  out,
  (_k, v) => (typeof v === "bigint" ? { __unexpected_bigint: v.toString() } : v),
  2,
);
if (json.includes("__unexpected_bigint")) throw new Error("bigint in meta object — golden format must be revisited");
writeFileSync("golden/meta/test_item.json", json + "\n");
const m = handler.entityMeta as { actions?: unknown[]; columns?: unknown[] };
console.log(`meta extracted: columns=${m.columns?.length} actions=${m.actions?.length}`);
