/**
 * extract-fle-erasure — behavioral golden extraction of the FLE erasure
 * circle (piece 9 — crypto-shredding, polyglot program). Executes the
 * scenario catalog through the REAL chain: fixture entity with secured
 * columns → REAL write path over the TRUE MeshDekCustody (documented mesh
 * double) → REAL obliviateRows primitive → REAL read/write paths after the
 * oblio, on live PG via the shared fixture path
 * (tools/fle-erasure-fixture.ts). Writes golden/fle-erasure/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 *
 * What is frozen and why it is deterministic: ciphertext bytes are never
 * frozen (random production iv — crypto is not the measured surface here);
 * they are positional-masked as `<cipher-N>`. uuids/timestamps are
 * positional-masked by the shared rule — token IDENTITY across a sequence
 * is the observable (repeat-oblio key-guard stability shows as the same
 * `<ts-N>` token; anonymized_at re-stamping shows as a new token). The
 * final table projection is semantic (presence booleans + versions + the
 * business shell), so the golden freezes the erasure CONTRACT, never the
 * volatile mechanics.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  executeFleEraScenario,
  makePool,
  maskEraVolatile,
  type EraScenario,
} from "./fle-erasure-fixture.ts";

const SEED_FULL = { name: "Mario Rossi", active: true, secret_text: "codice-fiscale-xyz", cold_note: "nota interna riservata" };
const SEED_PLAIN = { name: "Luigi Verdi", active: true };

const CASES: { id: string; scenario: EraScenario }[] = [
  // ── the oblio itself — SQL effects of the primitive ────────────────────
  // happy path: row with secured values written (real key minted in
  // crypto_keys by the real write path) → oblio → key destroyed + wrapped
  // nulled, row anonymized, version bumped 1→2.
  {
    id: "obliviate/happy-path",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "inspect" },
      ],
    },
  },
  // no-key no-op: a row whose payload never touched secured columns owns no
  // crypto_keys row — the key destruction matches nothing (legitimate no-op
  // by contract), the anonymized_at stamp still lands.
  {
    id: "obliviate/no-key-noop",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_PLAIN, save_as: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "inspect" },
      ],
    },
  },
  // the trash is not oblivion: a soft-deleted row is a target like any
  // other — anonymized_at stamped on the deleted shell too.
  {
    id: "obliviate/soft-deleted-target",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "delete", uuid_from: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "inspect" },
      ],
    },
  },
  // repeat-oblio key-guard: the second destruction UPDATE matches nothing
  // (destroyed_at IS NULL guard) — the destroyed_at token stays IDENTICAL
  // across the two inspections, while the always-apply stamp re-bumps the
  // version and re-stamps anonymized_at (primitive is not idempotent by
  // design: idempotence is the domain op's pre-check, never the primitive's).
  {
    id: "obliviate/repeat-key-guard",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "inspect" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "inspect" },
      ],
    },
  },
  // batch shape: two rows destroyed in ONE primitive call — the chain
  // support is the primitive's own shape (target-set-agnostic batch).
  {
    id: "obliviate/multi-target-batch",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "add", payload: { ...SEED_FULL, name: "Anna Bianchi" }, save_as: "r2" },
        { kind: "obliviate", targets: ["r1", "r2"] },
        { kind: "inspect" },
      ],
    },
  },
  // absent target: the uuid never existed — both UPDATEs match nothing,
  // never an error surface (the domain op owns target resolution).
  {
    id: "obliviate/absent-row-noop",
    scenario: {
      steps: [
        { kind: "obliviate", uuid_from: "00000000-0000-7000-8000-000000000001" },
        { kind: "inspect" },
      ],
    },
  },
  // ── the read circle — absence by physics, for everyone ─────────────────
  // contrast within one case: BEFORE the oblio the secured values decrypt
  // to their plaintext on the wire; AFTER, the same properties are absent
  // entirely — never an error, never a sentinel, never a null placeholder.
  // The business shell (name, active, version, anonymized_at) survives.
  {
    id: "read-after-erasure/absence-contrast",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "get", uuid_from: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "get", uuid_from: "r1" },
      ],
    },
  },
  // ── the write circle — the shell lives, the person never returns ───────
  // a secured write after the oblio resolves the custody, finds the
  // destroyed key and refuses with the typed error — custody never
  // resurrects erased data.
  {
    id: "write-after-erasure/refused-secured",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "get", uuid_from: "r1", save_as: "cur" },
        { kind: "update", uuid_from: "cur", payload: { secret_text: "tentativo-di-resurrezione", version: "$ref" } },
      ],
    },
  },
  // plaintext-only writes never touch the custody: the business shell
  // stays alive and updatable after the oblio — invoices must still
  // resolve, names still correctable.
  {
    id: "write-after-erasure/plaintext-allowed",
    scenario: {
      steps: [
        { kind: "add", payload: SEED_FULL, save_as: "r1" },
        { kind: "obliviate", uuid_from: "r1" },
        { kind: "get", uuid_from: "r1", save_as: "cur" },
        { kind: "update", uuid_from: "cur", payload: { name: "Mario Rossi (corretto)", version: "$ref" } },
      ],
    },
  },
];

const pool = makePool();
const out: { id: string; input: unknown; outcome: unknown }[] = [];
for (const c of CASES) {
  const raw = await executeFleEraScenario(pool, c.scenario);
  // golden capture applies the SAME positional masking the runner applies
  // to testee outcomes — one rule, two call sites, never testee-side.
  const outcome = maskEraVolatile(raw);
  out.push({ id: c.id, input: { arrange: c.scenario.arrange ?? { sql: [] }, steps: c.scenario.steps }, outcome });
  const thrown = (raw.steps as { kind: string }[]).filter((s) => s.kind === "thrown").length;
  console.log(`ok ${c.id}${thrown > 0 ? ` (${thrown} thrown steps)` : ""}`);
}
await pool.end();

mkdirSync("golden/fle-erasure", { recursive: true });
writeFileSync(
  "golden/fle-erasure/vectors.json",
  JSON.stringify(
    {
      surface: "fle-erasure",
      version: 1,
      generated_by:
        "extract-fle-erasure.ts — real chain: fixture entity (hot+cold secured) → REAL write path over the TRUE MeshDekCustody (documented in-memory mesh double) → REAL obliviateRows primitive on live PG → REAL read/write paths post-oblio; step-sequence outcomes frozen in order, ciphertext positional-masked (crypto never the surface), uuids/timestamps positional-masked (token identity is the relation observable), final semantic table projection",
      cases: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`golden/fle-erasure/vectors.json — ${out.length} cases`);
