/**
 * extract-fle-query-plane — behavioral golden extraction of the FLE RAM
 * query plane through the entity SERVICE list composition (piece 6 surface,
 * polyglot program). Executes the scenario catalog through the REAL
 * makeEntityService composition on live PG via the shared fixture path
 * (tools/fle-query-plane-fixture.ts), masks volatiles with the shared
 * positional rule, writes golden/fle-query-plane/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 *
 * The arrangement freezes ciphertext as INPUT DATA: plaintexts below are
 * sealed at extraction time by the deterministic fixture sealer (content-
 * derived iv) and the resulting SQL is frozen into the golden — replay is
 * verbatim bytes in every language, decryption re-emerges these plaintexts
 * through the fixed-DEK fake custody. The crypto is never the measured
 * surface here; the query-plane semantics are.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  executeFleQpScenario,
  makePool,
  sealSecuredInput,
  type FleQpScenario,
} from "./fle-query-plane-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const U = (n: number) => `00000000-0000-7000-8000-00000000000${n}`;
const TS = (d: number) => `2025-01-0${d}T00:00:00.000Z`;

interface RowSpec {
  name: string;
  active?: boolean;
  deleted?: boolean;
  updatedDay: number;
  secret_text?: string | null;
  secret_number?: number | null;
  cold_note?: string | null;
}

/** Deterministic arrangement row pair — base insert + ext insert carrying
 *  the sealed secured values (NULL literals where the plaintext is null:
 *  null is never sealed, piece 7.8). Distinct updated_at per row so the
 *  default sort is order-observable. */
function arrangeFleRow(n: number, spec: RowSpec): string[] {
  const del = spec.deleted === true;
  const base =
    `INSERT INTO "__SCHEMA__".fle_query_items (uuid, name, active, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES (` +
    `'${U(n)}','${spec.name}',${spec.active === false ? "false" : "true"},'${TS(1)}','fixture-seed','2025-01-0${spec.updatedDay}T00:00:00.000Z','fixture-seed',1,` +
    `${del ? `'${TS(2)}','fixture-seed'` : "NULL,NULL"})`;
  const sec: [string, unknown][] = [
    ["secret_text", spec.secret_text ?? null],
    ["secret_number", spec.secret_number ?? null],
    ["cold_note", spec.cold_note ?? null],
  ];
  if (sec.every(([, v]) => v === null || v === undefined)) return [base];
  const cell = (field: string, v: unknown): string =>
    v === null || v === undefined ? "NULL" : `'${sealSecuredInput(U(n), field, v)}'`;
  const ext =
    `INSERT INTO "__SCHEMA__".fle_query_items_pii (entity_uuid, secret_text, secret_number, cold_note) VALUES (` +
    `'${U(n)}',${cell("secret_text", spec.secret_text ?? null)},${cell("secret_number", spec.secret_number ?? null)},${cell("cold_note", spec.cold_note ?? null)})`;
  return [base, ext];
}

/** The shared row fixture — five rows covering the semantic space:
 *  duplicate secret_text values (exact-match multi-hit), a plaintext name
 *  sharing the secured needle (cross-plane search union), null secured
 *  cells (tri-state probes), numeric values chosen so string ordering and
 *  numeric ordering DISAGREE (100 < 200 < 9 lexicographically, 9 < 100 <
 *  200 numerically), one soft-deleted row (deleted-composition interplay). */
const FIXTURE_ROWS: [number, RowSpec][] = [
  [1, { name: "item-1", updatedDay: 1, secret_text: "alpha-apple", secret_number: 9, cold_note: "cold-one" }],
  [2, { name: "alpha-item", active: false, updatedDay: 2, secret_text: "beta-banana", secret_number: 100, cold_note: "cold-two" }],
  [3, { name: "item-3", updatedDay: 3, secret_text: "gamma-cherry", secret_number: 200, cold_note: null }],
  [4, { name: "item-4", updatedDay: 4, secret_text: null, secret_number: null, cold_note: "cold-four" }],
  [5, { name: "item-5", updatedDay: 5, deleted: true, secret_text: "alpha-apple", secret_number: 150, cold_note: "cold-five" }],
];

function arrangeRows(ns: number[]): string[] {
  const out: string[] = [];
  for (const [n, spec] of FIXTURE_ROWS) {
    if (!ns.includes(n)) continue;
    out.push(...arrangeFleRow(n, spec));
  }
  return out;
}

const ALL = [1, 2, 3, 4, 5];

const CASES: { id: string; scenario: FleQpScenario }[] = [
  // ── filters: equality / exact plane ────────────────────────────────────
  // fast-path exact match: the duplicate value lives on a DELETED row —
  // excluded by default composition, so only R1 surfaces.
  { id: "filter/equality-fast-path", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "=", value: "alpha-apple" }] } } } },
  // same probe with deleted INCLUDED — the index knows the deleted row, the
  // deleted-composition decides visibility: both duplicates surface.
  { id: "filter/equality-deleted-included", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "=", value: "alpha-apple" }], deleted_records: "INCLUDED" } } } },
  // ── filters: pattern plane ─────────────────────────────────────────────
  // ILIKE substring wrapping parity: no % in the wire value — the SQL-plane
  // translation wraps %value%, the RAM evaluation must answer identically.
  { id: "filter/ilike-substring-wrap", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "ILIKE", value: "apple" }] } } } },
  // LIKE single-char wildcard — `_` matches exactly one character.
  { id: "filter/like-underscore-wildcard", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "LIKE", value: "beta-banan_" }] } } } },
  // LIKE is case-sensitive (unlike ILIKE): uppercase needle matches nothing
  // — the AND-impossible honest empty answer.
  { id: "filter/like-case-sensitive-miss", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "LIKE", value: "BETA%" }] } } } },
  // ── filters: sets and null semantics ───────────────────────────────────
  { id: "filter/in-list", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "IN", value: ["alpha-apple", "gamma-cherry"] }] } } } },
  // NOT IN tri-state: NULL cells match NEITHER IN nor NOT IN — R4 never
  // surfaces here even though its value is not in the list.
  { id: "filter/not-in-tristate", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "NOT IN", value: ["alpha-apple"] }] } } } },
  { id: "filter/is-null", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "IS NULL", value: null }] } } } },
  { id: "filter/is-not-null", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "IS NOT NULL", value: null }] } } } },
  // the frozen plane divergence: `!=` is null-inclusive in the platform's
  // SQL rendering ((x IS NULL OR x != …)) but strict tri-state in the RAM
  // plane — NULL cells never match. The golden freezes the RAM truth.
  { id: "filter/not-equal-tristate", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "!=", value: "alpha-apple" }] } } } },
  // ── filters: typed numeric plane ───────────────────────────────────────
  // numeric comparison discriminator: 100/200/150 are > 50 numerically but
  // NOT lexicographically ("100" < "50" in string order) — a stringwise
  // implementation answers visibly wrong here.
  { id: "filter/numeric-gt-typed", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_number", op: ">", value: "50" }] } } } },
  { id: "filter/numeric-equality", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_number", op: "=", value: 9 }] } } } },
  // ── filters: cross-plane composition ───────────────────────────────────
  // mixed AND exactness: the secured branch evaluates in RAM (R1+R5 — the
  // deleted one included at this stage), re-enters as uuid IN, and the
  // plaintext predicate intersects in SQL — active=false rows and deleted
  // rows fall out by composition.
  { id: "filter/mixed-and-exactness", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "ILIKE", value: "alpha" }, { field: "active", op: "=", value: true }] } } } },
  // OR connector across planes: the secured branch unions in RAM, the
  // plaintext branch unions in SQL — R2 via ciphertext, R3 via plaintext.
  { id: "filter/or-connector-cross-plane", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { connector: "OR", filters: [{ field: "secret_text", op: "=", value: "beta-banana" }, { field: "name", op: "=", value: "item-3" }] } } } },
  // AND with empty secured intersection — the honest empty answer, never
  // an unfiltered match-all.
  { id: "filter/impossible-and-empty", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "secret_text", op: "=", value: "zzz-nope" }] } } } },
  // ── search: cross-plane union ──────────────────────────────────────────
  // the needle hits plaintext in R2's name (alpha-item) and ciphertext in
  // R1's secret_text (alpha-apple) — ONE unified answer across the planes.
  { id: "search/cross-plane-union", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { search: "alpha" } } } },
  // scoped search restricted to the secured column — RAM-only evaluation.
  { id: "search/secured-scope-hit", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { search: "beta", search_in: "secret_text" } } } },
  // entirely-secured scope with zero matches — the honest empty answer.
  { id: "search/secured-only-zero-empty", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { search: "zzz-nothing", search_in: "secret_text" } } } },
  // ── sort: RAM ordering plane ───────────────────────────────────────────
  // PG null semantics: NULLS LAST ascending — alpha, beta, gamma, then the
  // null row; the deleted duplicate is composition-excluded.
  { id: "sort/secured-asc-nulls-last", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { sort_key: "secret_text", sort_dir: "asc" } } } },
  { id: "sort/secured-desc-nulls-first", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { sort_key: "secret_text", sort_dir: "desc" } } } },
  // typed numeric ordering discriminator: 9 < 100 < 200 numerically — a
  // stringwise implementation orders "100" < "200" < "9" and fails here.
  { id: "sort/numeric-typed", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { sort_key: "secret_number", sort_dir: "asc" } } } },
  // in-memory page slicing with exact totals: page 2 of size 2 over the
  // RAM ordering — gamma then the null row, total 4.
  { id: "sort/secured-page2-slice", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { sort_key: "secret_text", sort_dir: "asc", page: "2", page_size: "2" } } } },
  // ── cold refusals — the cold column is displayable but carries zero
  // query power: filter and sort refuse fast, never a silent wrong answer ──
  { id: "cold/filter-refuses", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { filters: [{ field: "cold_note", op: "=", value: "cold-one" }] } } } },
  { id: "cold/sort-refuses", scenario: { arrange: { sql: arrangeRows(ALL) }, op: { kind: "list", query: { sort_key: "cold_note", sort_dir: "asc" } } } },
];

const pool = makePool();
const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const raw = await executeFleQpScenario(pool, c.scenario);
  // golden capture applies the SAME positional masking the runner applies
  // to testee outcomes — one rule, two call sites, never testee-side.
  const outcome = raw.kind === "returned" ? { ...raw, result: maskWriteVolatileDeep((raw as { result: unknown }).result) } : raw;
  out.push({ id: c.id, input: { arrange: c.scenario.arrange ?? { sql: [] }, op: c.scenario.op }, outcome });
  console.log(`${outcome.kind === "returned" ? "ok" : "THROWN"} ${c.id}`);
}
await pool.end();

mkdirSync("golden/fle-query-plane", { recursive: true });
writeFileSync(
  "golden/fle-query-plane/vectors.json",
  JSON.stringify(
    {
      surface: "fle-query-plane",
      version: 1,
      generated_by:
        "extract-fle-query-plane.ts — real chain: fixture entity (hot+cold secured) → Dal gateway with fixed-DEK fake custody → makeEntityService.list on live PG; arrangement ciphertext frozen as input data (deterministic fixture sealer), wire-shaped query descriptors, positional volatile masking",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/fle-query-plane/vectors.json — ${out.length} cases`);
