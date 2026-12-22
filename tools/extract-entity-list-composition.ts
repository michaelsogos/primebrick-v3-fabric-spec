/**
 * extract-entity-list-composition — behavioral golden extraction of the
 * entity SERVICE list-composition contract (W1 surface, polyglot program).
 * Executes the scenario catalog through the REAL makeEntityService
 * composition on live PG via the shared fixture path
 * (tools/list-composition-fixture.ts), masks volatiles with the shared
 * positional rule, writes golden/entity-list-composition/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeListScenario, makePool, type ListScenario } from "./list-composition-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const U = (n: number) => `00000000-0000-7000-8000-00000000000${n}`;
const TS = (d: number) => `2025-01-0${d}T00:00:00.000Z`;

/** Deterministic arrangement row — distinct updated_at per ordinal so
 *  default-sort scenarios are order-observable. */
function arrangeRow(n: number, over: { name?: string; description?: string | null; active?: boolean; deleted?: boolean; version?: number } = {}): string {
  const name = over.name ?? `item-${n}`;
  const desc = over.description === null ? "NULL" : `'${over.description ?? `description ${n}`}'`;
  const active = over.active === false ? "false" : "true";
  const del = over.deleted === true;
  return (
    `INSERT INTO "__SCHEMA__".list_items (uuid, name, description, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES (` +
    `'${U(n)}','${name}',${desc},${active},'${TS(1)}','fixture-seed','${TS(Math.min(n, 9))}','fixture-seed',${over.version ?? 1},` +
    `${del ? `'${TS(2)}','fixture-seed'` : "NULL,NULL"})`
  );
}
const rows = (ns: number[], over?: Parameters<typeof arrangeRow>[1]) => ns.map((n) => arrangeRow(n, over));

const CASES: { id: string; scenario: ListScenario }[] = [
  // ── pagination ─────────────────────────────────────────────────────────
  { id: "pagination/defaults", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: {} } } },
  { id: "pagination/explicit-page2", scenario: { arrange: { sql: rows([1, 2, 3, 4, 5]) }, op: { kind: "list", query: { page: "2", page_size: "2" } } } },
  { id: "pagination/invalid-page-zero", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page: "0" } } } },
  { id: "pagination/invalid-page-negative", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page: "-3" } } } },
  { id: "pagination/invalid-page-nonnumeric", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page: "abc" } } } },
  { id: "pagination/invalid-page-size-zero", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page_size: "0" } } } },
  { id: "pagination/page-size-over-max", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page_size: "251" } } } },
  { id: "pagination/page-size-at-max", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { page_size: "250" } } } },
  { id: "pagination/out-of-range-probe", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { page: "5", page_size: "2" } } } },
  { id: "pagination/empty-filter-page1", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { search: "zzz-no-match" } } } },
  { id: "pagination/empty-filter-page2-no-throw", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { search: "zzz-no-match", page: "2" } } } },
  // ── sorting ────────────────────────────────────────────────────────────
  { id: "sorting/default-updated-desc", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: {} } } },
  { id: "sorting/explicit-name-asc", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { sort_key: "name", sort_dir: "asc" } } } },
  { id: "sorting/explicit-name-desc-uppercase", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { sort_key: "name", sort_dir: "DESC" } } } },
  { id: "sorting/invalid-key-rejected", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { sort_key: "hacker" } } } },
  { id: "sorting/version-key", scenario: { arrange: { sql: [arrangeRow(1, { version: 1 }), arrangeRow(2, { version: 2 })] }, op: { kind: "list", query: { sort_key: "version" } } } },
  // ── search ─────────────────────────────────────────────────────────────
  { id: "search/basic-ilike", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { search: "item-1" } } } },
  { id: "search/case-insensitive", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { search: "ITEM-1" } } } },
  { id: "search/wildcard-star", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { search: "item-*" } } } },
  { id: "search/wildcard-question", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { search: "item-?" } } } },
  { id: "search/escaped-wildcard-literal", scenario: { arrange: { sql: [arrangeRow(1, { name: "item-*" })] }, op: { kind: "list", query: { search: "item-\\*" } } } },
  { id: "search/description-hit-default-scope", scenario: { arrange: { sql: [arrangeRow(1, { description: "uniqueneedle" })] }, op: { kind: "list", query: { search: "uniqueneedle" } } } },
  { id: "search/search-in-valid-name", scenario: { arrange: { sql: [arrangeRow(1, { description: "uniqueneedle" })] }, op: { kind: "list", query: { search: "uniqueneedle", search_in: "name" } } } },
  { id: "search/search-in-csv", scenario: { arrange: { sql: [arrangeRow(1, { description: "uniqueneedle" })] }, op: { kind: "list", query: { search: "uniqueneedle", search_in: "name,description" } } } },
  { id: "search/search-in-invalid-fail-closed", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { search: "item", search_in: "password" } } } },
  { id: "search/search-in-nonsearchable-active", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { search: "true", search_in: "active" } } } },
  // ── filters ────────────────────────────────────────────────────────────
  { id: "filters/eq-active", scenario: { arrange: { sql: [arrangeRow(1), arrangeRow(2, { active: false })] }, op: { kind: "list", query: { filters: [{ field: "active", op: "=", value: true }] } } } },
  { id: "filters/ilike-name", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { filters: [{ field: "name", op: "ILIKE", value: "%item-1%" }] } } } },
  { id: "filters/in-names", scenario: { arrange: { sql: rows([1, 2, 3]) }, op: { kind: "list", query: { filters: [{ field: "name", op: "IN", value: ["item-1", "item-3"] }] } } } },
  { id: "filters/is-null-description", scenario: { arrange: { sql: [arrangeRow(1, { description: null }), arrangeRow(2)] }, op: { kind: "list", query: { filters: [{ field: "description", op: "IS NULL", value: null }] } } } },
  { id: "filters/invalid-op-rejected", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { filters: [{ field: "active", op: "eq", value: true }] } } } },
  { id: "filters/invalid-field-rejected", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { filters: [{ field: "hacker", op: "=", value: "x" }] } } } },
  // ── deleted_records ────────────────────────────────────────────────────
  { id: "deleted/default-excluded", scenario: { arrange: { sql: [arrangeRow(1), arrangeRow(2, { deleted: true })] }, op: { kind: "list", query: {} } } },
  { id: "deleted/included", scenario: { arrange: { sql: [arrangeRow(1), arrangeRow(2, { deleted: true })] }, op: { kind: "list", query: { deleted_records: "INCLUDED" } } } },
  { id: "deleted/only", scenario: { arrange: { sql: [arrangeRow(1), arrangeRow(2, { deleted: true })] }, op: { kind: "list", query: { deleted_records: "ONLY" } } } },
  { id: "deleted/invalid-rejected", scenario: { arrange: { sql: rows([1]) }, op: { kind: "list", query: { deleted_records: "MAYBE" } } } },
  { id: "deleted/lowercase-normalized", scenario: { arrange: { sql: [arrangeRow(1), arrangeRow(2, { deleted: true })] }, op: { kind: "list", query: { deleted_records: "included" } } } },
  // ── shaping ────────────────────────────────────────────────────────────
  { id: "shaping/nullable-null-projection", scenario: { arrange: { sql: [arrangeRow(1, { description: null })] }, op: { kind: "list", query: {} } } },
  { id: "shaping/page-echo-exact", scenario: { arrange: { sql: rows([1, 2, 3, 4, 5]) }, op: { kind: "list", query: { page: "1", page_size: "3" } } } },
  // ── service-actor resolution (W-PLATFIX.1 — the first measurement ever of
  // the `system:<code>` path; every pre-existing fixture stamps plain actors,
  // which is exactly why the join-multiplication mine was invisible) ──────
  //
  // End-user contract under test: a registry carrying MULTIPLE rows for the
  // same service code (legal by design — re-registration at a new address
  // leaves the old row as offline history) must NEVER multiply list rows,
  // and the display resolves the deterministic winner (online-first, then
  // most-recent). The distinct row NAMES make the winner observable in the
  // outcome, not just the row count.
  {
    id: "service-actor/duplicated-registry-no-multiplication",
    scenario: {
      arrange: {
        sql: [
          `INSERT INTO "__SCHEMA__".list_items (uuid, name, description, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES ('00000000-0000-7000-8000-0000000000f1','svc-item-1','written by the service',true,'2025-01-01T00:00:00.000Z','system:fabricsvc','2025-01-01T00:00:00.000Z','system:fabricsvc',1,NULL,NULL)`,
          `INSERT INTO "__SCHEMA__".list_items (uuid, name, description, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES ('00000000-0000-7000-8000-0000000000f2','svc-item-2','written by the service',true,'2025-01-01T00:00:00.000Z','system:fabricsvc','2025-01-02T00:00:00.000Z','system:fabricsvc',1,NULL,NULL)`,
          `INSERT INTO public.service_registry (code, base_url, name, status, updated_at) VALUES ('fabricsvc','http://fabric-svc-old-host:9999','fabric-svc-OLD-offline','offline','2025-01-01T00:00:00.000Z')`,
          `INSERT INTO public.service_registry (code, base_url, name, status, updated_at) VALUES ('fabricsvc','http://fabric-svc-new-host:9998','fabric-svc-NEW-online','online','2025-01-02T00:00:00.000Z')`,
        ],
        teardown_sql: [`DELETE FROM public.service_registry WHERE code = 'fabricsvc'`],
      },
      op: { kind: "list", query: {} },
    },
  },
  {
    id: "service-actor/offline-fallback-most-recent",
    scenario: {
      arrange: {
        sql: [
          `INSERT INTO "__SCHEMA__".list_items (uuid, name, description, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES ('00000000-0000-7000-8000-0000000000f3','svc-item-3','written by the service',true,'2025-01-01T00:00:00.000Z','system:fabricsvc2','2025-01-01T00:00:00.000Z','system:fabricsvc2',1,NULL,NULL)`,
          `INSERT INTO public.service_registry (code, base_url, name, status, updated_at) VALUES ('fabricsvc2','http://fabric-svc2-older:9997','fabric-svc2-OLDER','offline','2025-01-01T00:00:00.000Z')`,
          `INSERT INTO public.service_registry (code, base_url, name, status, updated_at) VALUES ('fabricsvc2','http://fabric-svc2-newer:9996','fabric-svc2-NEWER','offline','2025-01-03T00:00:00.000Z')`,
        ],
        teardown_sql: [`DELETE FROM public.service_registry WHERE code = 'fabricsvc2'`],
      },
      op: { kind: "list", query: {} },
    },
  },
  {
    id: "service-actor/unmatched-system-actor-falls-back",
    scenario: {
      arrange: {
        sql: [
          `INSERT INTO "__SCHEMA__".list_items (uuid, name, description, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES ('00000000-0000-7000-8000-0000000000f4','svc-item-4','written by a ghost service',true,'2025-01-01T00:00:00.000Z','system:ghostsvc','2025-01-01T00:00:00.000Z','system:ghostsvc',1,NULL,NULL)`,
        ],
      },
      op: { kind: "list", query: {} },
    },
  },
];

const pool = makePool();
const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const raw = await executeListScenario(pool, c.scenario);
  // golden capture applies the SAME positional masking the runner applies
  // to testee outcomes — one rule, two call sites, never testee-side.
  const outcome = raw.kind === "returned" ? { ...raw, result: maskWriteVolatileDeep((raw as { result: unknown }).result) } : raw;
  out.push({ id: c.id, input: { arrange: c.scenario.arrange ?? { sql: [] }, op: c.scenario.op }, outcome });
  console.log(`${outcome.kind === "returned" ? "ok" : "THROWN"} ${c.id}`);
}
await pool.end();

mkdirSync("golden/entity-list-composition", { recursive: true });
writeFileSync(
  "golden/entity-list-composition/vectors.json",
  JSON.stringify(
    {
      surface: "entity-list-composition",
      version: 1,
      generated_by:
        "extract-entity-list-composition.ts — real chain: fixture entity → Dal gateway → makeEntityService.list on live PG; wire-shaped query descriptors, positional volatile masking",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/entity-list-composition/vectors.json — ${out.length} cases`);
