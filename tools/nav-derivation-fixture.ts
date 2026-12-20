/**
 * nav-derivation-fixture — fixture entity route decls + authored nav
 * skeletons for the nav-derivation surface (W3): the SAME entity
 * declarations that build routes also derive the module navigation tree.
 * Pure function extraction (no live PG, no services): the derivation is
 * structural by contract — facet carriers are plain data objects, never
 * class instances, so scenarios are fully serializable and native ports
 * rebuild identical input shapes in their own vocabulary.
 *
 * Scenario documents are snake_case wire-shaped; the executor maps them
 * onto the camelCase runtime properties the TS reference reads
 * (tableName/dictFacet/relationFacet/reasonCompanionFacet are JS property
 * names, never wire data). Python testees map the same documents onto
 * their snake_case-native port input — one scenario, two honest readings.
 */
import { deriveEntityNav } from "../../primebrick-v3-sdk/dist/http/derive-entity-nav.js";
import { describeValue } from "./read-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

export interface NavScenario {
  /** entity route decls — wire-shaped (snake_case): the executor maps them
   *  onto the TS runtime shape; python testees consume them natively. */
  decls: Record<string, unknown>[];
  /** the authored nav skeleton exactly as a brick author writes it — null
   *  encodes the absent-declaration case (derivation passes through). */
  nav: Record<string, unknown> | null;
  /** derivation options — module_code + suppress_entities (array in the
   *  document, Set in the runtime). */
  opts: { module_code: string; suppress_entities?: string[] };
}

/** camelCase property names the TS reference reads on the facet carrier —
 *  the snake→camel map lives here exactly once (never in the derivation). */
function toTsService(service: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (service.table_name !== undefined) out.tableName = service.table_name;
  if (service.dict_facet !== undefined) out.dictFacet = service.dict_facet;
  if (service.relation_facet !== undefined) out.relationFacet = service.relation_facet;
  if (service.reason_companion_facet !== undefined) {
    const rcf = service.reason_companion_facet as Record<string, unknown>;
    out.reasonCompanionFacet = {
      ownerTable: rcf.owner_table,
      parentField: rcf.parent_field,
      kind: rcf.kind,
    };
  }
  return out;
}

function toTsDecl(decl: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...decl };
  out.entityName = decl.entity_name;
  delete out.entity_name;
  if (decl.service) out.service = toTsService(decl.service as Record<string, unknown>);
  return out;
}

export function executeNavScenario(scenario: NavScenario): Record<string, unknown> {
  try {
    const decls = scenario.decls.map(toTsDecl) as never[];
    const nav = scenario.nav === null ? undefined : (scenario.nav as never);
    const opts = {
      module_code: scenario.opts.module_code,
      suppress_entities: new Set(scenario.opts.suppress_entities ?? []),
    };
    const derived = deriveEntityNav(decls, nav, opts);
    // undefined is not JSON-representable — the absent result is encoded
    // null; the distinction input-absent vs output-absent is carried by the
    // scenario input itself.
    return { kind: "returned", result: maskWriteVolatileDeep(describeValue(derived ?? null)) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
  }
}

// ── canonical building blocks — shared so extractor and testees reference
// identical shapes. ─────────────────────────────────────────────────────────

/** The canonical authored skeleton: empty tree, empty routes, self-rooted
 *  prefix — everything in the output is derivation-produced. */
export function skeletonSelfRooted(prefix: string, access: string): Record<string, unknown> {
  return { route_prefixes: [prefix], access, nav: [], routes: [] };
}

/** Minimal standard-entity decl builder — permissions/meta overridable per
 *  scenario; the facet carrier is plain data by contract. */
export function standardDecl(overrides?: {
  entity_name?: string;
  table_name?: string;
  permissions?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  service_extra?: Record<string, unknown>;
  nav_false?: boolean;
}): Record<string, unknown> {
  const entity = overrides?.entity_name ?? "nav_item";
  const table = overrides?.table_name ?? "nav_items";
  const decl: Record<string, unknown> = {
    entity_name: entity,
    service: { table_name: table, ...(overrides?.service_extra ?? {}) },
    permissions: overrides?.permissions ?? { list: "fixture.nav_item.list", create: "fixture.nav_item.create" },
    meta: overrides?.meta ?? {
      uid: "uuid",
      columns: [
        { key: "name", label_key: "fixture.entities.nav_item.fields.name", type: "text", order: 10 },
        { key: "note", label_key: "fixture.entities.nav_item.fields.note", type: "text", order: 20 },
        { key: "enabled", label_key: "fixture.entities.nav_item.fields.enabled", type: "boolean", order: 30 },
      ],
    },
  };
  if (overrides?.nav_false) decl.nav = false;
  return decl;
}
