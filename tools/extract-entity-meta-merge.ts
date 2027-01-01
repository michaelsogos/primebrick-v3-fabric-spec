/**
 * extract-entity-meta-merge — golden extraction of the wire-meta MERGE
 * contract (W1 surface): input (authored UX fragment, fixture entity
 * declaration), output merged meta. Pure function — no live PG.
 * Golden files are extraction OUTPUT — never hand-edited.
 *
 * This surface REPLACES the circular entity-meta measurement: what is
 * measured here is the transformation, never a frozen constant.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeMergeScenario, FRAG, type MergeScenario } from "./meta-merge-fixture.ts";

const CASES: { id: string; scenario: MergeScenario }[] = [
  // ── the canonical merge: three authored domain columns, infrastructure
  // auto-derived (audit band/uuid/version never authored). ────────────────
  { id: "merge/canonical-audit-family", scenario: { entity: "merge_item", authored: FRAG.basic() } },
  // ── authored default override: the legal channel — derived never stomps.
  {
    id: "merge/authored-default-override",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "note", label_key: "fixture.entities.merge_item.fields.note", type: "text", order: 20 },
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 30, default: false },
        ],
      },
    },
  },
  // ── hidden opt-out: the column disappears entirely from the wire meta.
  {
    id: "merge/hidden-opt-out",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "note", label_key: "fixture.entities.merge_item.fields.note", type: "text", order: 20, hidden: true },
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 30 },
        ],
      },
    },
  },
  // ── unknown authored column: what does the merge do with a key that has
  // no physical column? (drift channel — measured, never assumed). ────────
  {
    id: "merge/unknown-column-key",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
          { key: "ghost", label_key: "fixture.entities.merge_item.fields.ghost", type: "text", order: 15 },
        ],
      },
    },
  },
  // ── nullable authoring mismatch: authored says nothing, class facts win. ─
  {
    id: "merge/order-rearranged",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 5 },
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 40 },
        ],
      },
    },
  },
  // ── W-META.1 — the FLE merge contract. The fixture carries a cold-secured
  // (secret_note) and a hot+personal secured (hot_note) text column. ──────
  // auto-derived: both secured columns absent from the fragment — the merge
  // serves the class facts on the derived columns; the query flags follow
  // the auto-derived construction exactly (measured, never assumed).
  {
    id: "merge/secured-auto-derived",
    scenario: {
      entity: "merge_secured",
      authored: {
        entity: "merge_secured",
        translation_key: "merge_secured",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_secured.fields.name", type: "text", order: 10 },
          { key: "note", label_key: "fixture.entities.merge_secured.fields.note", type: "text", order: 20 },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  // cold declared — the reference authoring pattern (customer_consents):
  // label/type/order/visibility authored, the merge injects the facts and
  // forces every query flag OFF explicitly.
  {
    id: "merge/secured-cold-declared",
    scenario: {
      entity: "merge_secured",
      authored: {
        entity: "merge_secured",
        translation_key: "merge_secured",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_secured.fields.name", type: "text", order: 10 },
          { key: "secret_note", label_key: "fixture.entities.merge_secured.fields.secret_note", type: "text", order: 20, default_visible: false },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  // hot declared — query power intact: no enforcement, flags derive by the
  // ordinary rules; the facts serve hot:true + the personal_data marker.
  {
    id: "merge/secured-hot-declared",
    scenario: {
      entity: "merge_secured",
      authored: {
        entity: "merge_secured",
        translation_key: "merge_secured",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_secured.fields.name", type: "text", order: 10 },
          { key: "hot_note", label_key: "fixture.entities.merge_secured.fields.hot_note", type: "text", order: 20, default_visible: false },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  // cold contradiction — authoring a query flag truthy on ciphertext is a
  // construction error at declaration time (measured byte-exact).
  {
    id: "merge/secured-cold-contradiction-throws",
    scenario: {
      entity: "merge_secured",
      authored: {
        entity: "merge_secured",
        translation_key: "merge_secured",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_secured.fields.name", type: "text", order: 10 },
          { key: "secret_note", label_key: "fixture.entities.merge_secured.fields.secret_note", type: "text", order: 20, sortable: true },
        ],
      },
    },
  },
  // secured facts authored — class facts never restate by hand (drift).
  {
    id: "merge/secured-facts-authored-throws",
    scenario: {
      entity: "merge_secured",
      authored: {
        entity: "merge_secured",
        translation_key: "merge_secured",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_secured.fields.name", type: "text", order: 10 },
          { key: "secret_note", label_key: "fixture.entities.merge_secured.fields.secret_note", type: "text", order: 20, secured: true },
        ],
      },
    },
  },
  // ── W-SEQDER.1 — the sequence-binding merge contract. The fixture carries
  // a @SequenceField-bound varchar column (doc_number, pattern INV-{seq:5}).
  // derived: the column declared bare (label/type/order) — the merge serves
  // format:"sequence" + system_generated:true + seq.uuid/seq.name deterministic
  // (column-constraints.ts:185-194), never authored.
  {
    id: "merge/seq-bound-derived",
    scenario: {
      entity: "merge_seq",
      authored: {
        entity: "merge_seq",
        translation_key: "merge_seq",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_seq.fields.name", type: "text", order: 10 },
          { key: "doc_number", label_key: "fixture.entities.merge_seq.fields.doc_number", type: "text", order: 20 },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  // surface-config half merges under the derived identity: authored
  // modes/default_mode/allow_create survive, uuid/name arrive from the binding.
  {
    id: "merge/seq-surface-config-merges",
    scenario: {
      entity: "merge_seq",
      authored: {
        entity: "merge_seq",
        translation_key: "merge_seq",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_seq.fields.name", type: "text", order: 10 },
          { key: "doc_number", label_key: "fixture.entities.merge_seq.fields.doc_number", type: "text", order: 20, seq: { modes: ["select"], default_mode: "select", allow_create: false } },
        ],
      },
    },
  },
  // format authored on the bound column — construction error byte-exact.
  {
    id: "merge/seq-format-authored-throws",
    scenario: {
      entity: "merge_seq",
      authored: {
        entity: "merge_seq",
        translation_key: "merge_seq",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "doc_number", label_key: "fixture.entities.merge_seq.fields.doc_number", type: "text", order: 20, format: "sequence" },
        ],
      },
    },
  },
  // seq.uuid/seq.name authored — the binding owns them, construction error.
  {
    id: "merge/seq-identity-authored-throws",
    scenario: {
      entity: "merge_seq",
      authored: {
        entity: "merge_seq",
        translation_key: "merge_seq",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "doc_number", label_key: "fixture.entities.merge_seq.fields.doc_number", type: "text", order: 20, seq: { uuid: "00000000-0000-5000-8000-000000000000" } },
        ],
      },
    },
  },
  // format:"sequence" authored on a NON-bound column (merge_item.name) —
  // the class owns the binding, construction error.
  {
    id: "merge/seq-without-binding-throws",
    scenario: {
      entity: "merge_item",
      authored: {
        ...FRAG.basic(),
        columns: [
          { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10, format: "sequence" },
        ],
      },
    },
  },
  // system_generated authored — derived from the binding, never by hand.
  {
    id: "merge/system-generated-authored-throws",
    scenario: {
      entity: "merge_seq",
      authored: {
        entity: "merge_seq",
        translation_key: "merge_seq",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "doc_number", label_key: "fixture.entities.merge_seq.fields.doc_number", type: "text", order: 20, system_generated: true },
        ],
      },
    },
  },
  // ── residuo root 18 — the depends_on cascade contract. The fixture
  // carries two @Ref-declared uuid columns; the authored fragment mirrors
  // the production cascade shape (crm customer_accounts/list-config.ts:31):
  // the dependent column authors `depends_on` verbatim, the parent authors
  // nothing. The merge must derive type:"ref" + ref.entity from the class
  // facts on BOTH columns and preserve the authored depends_on byte-exact —
  // derived facts and authored cascade facts coexist, never stomp. ────────
  {
    id: "merge/ref-depends-on-preserved",
    scenario: {
      entity: "merge_ref",
      authored: {
        entity: "merge_ref",
        translation_key: "merge_ref",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_ref.fields.name", type: "text", order: 10 },
          { key: "customer_uuid", label_key: "fixture.entities.merge_ref.fields.customer_uuid", type: "ref", order: 20 },
          {
            key: "local_address_uuid",
            label_key: "fixture.entities.merge_ref.fields.local_address_uuid",
            type: "ref",
            order: 30,
            depends_on: { field: "customer_uuid", filter_field: "customer_uuid" },
          },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  // ── closure wave (py-authoring-verbs-closure task 6) — the depends_on
  // validation NEGATIVES. The reference validation existed since column-
  // constraints but the extraction never measured it: malformed cascade
  // declarations must REFUSE byte-exactly, in every language. Three
  // contract edges of the oracle (meta/column-constraints.ts:519-575):
  // the pivot must be a physical column; hidden pivots are forbidden for
  // interactive facets; filter_field only lives on type:"ref" columns. ──
  {
    id: "merge/depends-on-pivot-not-physical",
    scenario: {
      entity: "merge_ref",
      authored: {
        entity: "merge_ref",
        translation_key: "merge_ref",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_ref.fields.name", type: "text", order: 10 },
          { key: "customer_uuid", label_key: "fixture.entities.merge_ref.fields.customer_uuid", type: "ref", order: 20 },
          {
            key: "local_address_uuid",
            label_key: "fixture.entities.merge_ref.fields.local_address_uuid",
            type: "ref",
            order: 30,
            depends_on: { field: "ghost_column", filter_field: "customer_uuid" },
          },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  {
    id: "merge/depends-on-hidden-pivot-interactive",
    scenario: {
      entity: "merge_ref",
      authored: {
        entity: "merge_ref",
        translation_key: "merge_ref",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_ref.fields.name", type: "text", order: 10 },
          { key: "customer_uuid", label_key: "fixture.entities.merge_ref.fields.customer_uuid", type: "ref", order: 20, hidden: true },
          {
            key: "local_address_uuid",
            label_key: "fixture.entities.merge_ref.fields.local_address_uuid",
            type: "ref",
            order: 30,
            depends_on: { field: "customer_uuid", filter_field: "customer_uuid" },
          },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
  {
    id: "merge/depends-on-filter-field-nonref",
    scenario: {
      entity: "merge_ref",
      authored: {
        entity: "merge_ref",
        translation_key: "merge_ref",
        entities_ns: "fixture",
        uid: "uuid",
        display_field: "name",
        columns: [
          { key: "name", label_key: "fixture.entities.merge_ref.fields.name", type: "text", order: 10 },
          { key: "customer_uuid", label_key: "fixture.entities.merge_ref.fields.customer_uuid", type: "ref", order: 20 },
          {
            key: "name",
            label_key: "fixture.entities.merge_ref.fields.name",
            type: "text",
            order: 30,
            depends_on: { field: "customer_uuid", filter_field: "customer_uuid" },
          },
        ],
        table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
      },
    },
  },
];

const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const outcome = executeMergeScenario(c.scenario);
  out.push({ id: c.id, input: c.scenario, outcome });
  console.log(`${outcome.kind === "returned" ? "ok" : "THROWN"} ${c.id}`);
}

mkdirSync("golden/entity-meta-merge", { recursive: true });
writeFileSync(
  "golden/entity-meta-merge/vectors.json",
  JSON.stringify(
    {
      surface: "entity-meta-merge",
      version: 1,
      generated_by:
        "extract-entity-meta-merge.ts — pure merge chain: authored UX fragment × fixture entity class → withColumnConstraints output; positional volatile masking",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/entity-meta-merge/vectors.json — ${out.length} cases`);
