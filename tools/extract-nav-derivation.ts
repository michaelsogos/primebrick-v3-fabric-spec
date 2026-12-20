/**
 * extract-nav-derivation — golden extraction of the entity-nav DERIVATION
 * contract (W3 surface): input (entity route decls, authored nav skeleton,
 * derivation opts), output the extended ModuleNavDeclaration. Pure function
 * — no live PG, no services; facet carriers are plain data by contract.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeNavScenario, skeletonSelfRooted, standardDecl, type NavScenario } from "./nav-derivation-fixture.ts";

const MOD = "fixture";
const SKEL = () => skeletonSelfRooted("/fixture", "access.fixture");

const CASES: { id: string; scenario: NavScenario }[] = [
  // ── the canonical derivation: one standard entity, empty authored tree —
  // operational_area group materialized, list+create leaves, list+create
  // routes with form fields. ──────────────────────────────────────────────
  { id: "happy/standard-list-create-selfrooted", scenario: { decls: [standardDecl()], nav: SKEL(), opts: { module_code: MOD } } },

  // ── read-only entity: list permission without create — list leaf only,
  // no create leaf, no create route. ──────────────────────────────────────
  {
    id: "happy/standard-readonly-no-create",
    scenario: {
      decls: [standardDecl({ permissions: { list: "fixture.nav_item.list" } })],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── no list permission — nothing derives at all (the leaf never outlives
  // the surface it points at). ────────────────────────────────────────────
  {
    id: "happy/no-list-permission-nothing-derives",
    scenario: {
      decls: [standardDecl({ permissions: { create: "fixture.nav_item.create" } })],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── nav:false opt-out — the entity keeps routes but contributes no leaf. ─
  {
    id: "happy/nav-false-optout",
    scenario: { decls: [standardDecl({ nav_false: true })], nav: SKEL(), opts: { module_code: MOD } },
  },

  // ── suppressed entity (builtin-owned) — derivation never touches it. ────
  {
    id: "happy/suppressed-entity",
    scenario: { decls: [standardDecl()], nav: SKEL(), opts: { module_code: MOD, suppress_entities: ["nav_item"] } },
  },

  // ── relation facet — NEVER a leaf: bridge entities serve machine
  // consumers only. ───────────────────────────────────────────────────────
  {
    id: "happy/relation-facet-never-leaf",
    scenario: {
      decls: [standardDecl({ service_extra: { relation_facet: { kind: "bridge" } } })],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── dict facet — one leaf under the recursive settings/enumerators path,
  // dict route kind. ──────────────────────────────────────────────────────
  {
    id: "happy/dict-under-settings-enumerators",
    scenario: {
      decls: [standardDecl({ service_extra: { dict_facet: { kind: "vocabulary" } } })],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── dict reason companion — the VERTICAL path by construction: owner →
  // field → kind, never the monster-segment flat slug. ────────────────────
  {
    id: "happy/dict-reason-companion-vertical",
    scenario: {
      decls: [
        standardDecl({
          table_name: "customers_deleted_at_reasons",
          service_extra: {
            dict_facet: { kind: "vocabulary" },
            reason_companion_facet: { owner_table: "customers", parent_field: "deleted_at", kind: "vocab" },
          },
        }),
      ],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── placement precedence step 2 — meta.navigation.group_path wins over
  // every structural default. ─────────────────────────────────────────────
  {
    id: "happy/placement-meta-group-path",
    scenario: {
      decls: [
        standardDecl({
          meta: {
            uid: "uuid",
            navigation: { group_path: ["inventory", "stock"] },
            columns: [{ key: "name", label_key: "fixture.entities.nav_item.fields.name", type: "text", order: 10 }],
          },
        }),
      ],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── placement precedence step 3a — authored default_operational_group. ──
  {
    id: "happy/placement-default-operational-group",
    scenario: {
      decls: [standardDecl()],
      nav: { ...SKEL(), default_operational_group: "item_management" },
      opts: { module_code: MOD },
    },
  },

  // ── placement precedence step 3b — shared-system two-segment prefix: NOT
  // self-rooted, standard entities land at the tree root. ─────────────────
  {
    id: "happy/placement-shared-system-root",
    scenario: {
      decls: [standardDecl()],
      nav: skeletonSelfRooted("/system/fixture", "access.system.fixture"),
      opts: { module_code: MOD },
    },
  },

  // ── the cosmetic merge: authored leaf same href carries icon/order/
  // default onto the derived leaf — structure (id/sidebar) never overridden. ─
  {
    id: "happy/authored-cosmetic-merge",
    scenario: {
      decls: [standardDecl()],
      nav: {
        ...SKEL(),
        nav: [
          {
            kind: "group",
            id: "operational_area",
            label_key: "app.nav.groups.operational_area",
            children: [
              { id: "nav_items", label_key: "fixture.nav_items.nav", href: "/fixture/nav_items", icon: "box", order: 3, default: true },
            ],
          },
        ],
      },
      opts: { module_code: MOD },
    },
  },

  // ── two standard entities derive in declaration order into one tree. ────
  {
    id: "happy/multi-entity-one-tree",
    scenario: {
      decls: [
        standardDecl(),
        standardDecl({ entity_name: "stock_entry", table_name: "stock_entries", permissions: { list: "fixture.stock_entry.list" } }),
      ],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── createFormFields filtering: audited/managed/kind/hidden/uid/version
  // never client-supplied; surviving fields ordered by meta order. ────────
  {
    id: "happy/createformfields-filtering",
    scenario: {
      decls: [
        standardDecl({
          meta: {
            uid: "uuid",
            columns: [
              { key: "uuid", order: 1, managed: true },
              { key: "name", order: 10 },
              { key: "note", order: 20 },
              { key: "enabled", order: 30 },
              { key: "internal_comment", order: 40, hidden: true },
              { key: "display_name", order: 50, kind: "computed" },
              { key: "version", order: 2000 },
              { key: "created_at", order: 2100, audited: true },
              { key: "created_by", order: 2110, audited: true },
            ],
          },
        }),
      ],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── absent authored nav — the derivation passes through (undefined input
  // encoded null in the scenario, null result in the outcome). ────────────
  { id: "shape/no-authored-nav-passthrough", scenario: { decls: [standardDecl()], nav: null, opts: { module_code: MOD } } },

  // ── empty decls — the authored nav returns unchanged. ──────────────────
  { id: "shape/empty-decls-passthrough", scenario: { decls: [], nav: SKEL(), opts: { module_code: MOD } } },

  // ── no route prefixes — nothing to build hrefs on, unchanged. ──────────
  {
    id: "shape/no-route-prefix-passthrough",
    scenario: { decls: [standardDecl()], nav: { route_prefixes: [], access: "access.fixture", nav: [], routes: [] }, opts: { module_code: MOD } },
  },

  // ── missing tableName without nav:false — loud failure, exact message. ──
  {
    id: "neg/missing-table-name-throws",
    scenario: {
      decls: [{ entity_name: "nav_item", service: {}, permissions: { list: "x" }, meta: { uid: "uuid", columns: [] } }],
      nav: SKEL(),
      opts: { module_code: MOD },
    },
  },

  // ── group path segment colliding with a LEAF — a leaf can never become
  // a container; the algebra throws loud. ─────────────────────────────────
  {
    id: "neg/group-path-leaf-collision-throws",
    scenario: {
      decls: [standardDecl()],
      nav: {
        ...SKEL(),
        nav: [{ id: "operational_area", label_key: "fixture.operational_area.nav", href: "/fixture/operational_area" }],
      },
      opts: { module_code: MOD },
    },
  },
];

const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const outcome = executeNavScenario(c.scenario);
  out.push({ id: c.id, input: c.scenario, outcome });
  console.log(`${outcome.kind === "returned" ? "ok" : "THROWN"} ${c.id}`);
}

mkdirSync("golden/nav-derivation", { recursive: true });
writeFileSync(
  "golden/nav-derivation/vectors.json",
  JSON.stringify(
    {
      surface: "nav-derivation",
      version: 1,
      generated_by:
        "extract-nav-derivation.ts — pure derivation chain: entity route decls × authored nav skeleton → deriveEntityNav output; facet carriers plain data by contract",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/nav-derivation/vectors.json — ${out.length} cases`);
