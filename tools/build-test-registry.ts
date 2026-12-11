/**
 * build-test-registry — machine generator of the canonical test-case
 * registry (M3.1). Reads the golden corpora declared in spec/manifest.json
 * and emits registry/test-cases.json. NEVER hand-edited output: the oracle
 * property (byte-identical regeneration) is enforced by specs/test-registry.spec.ts,
 * same doctrine as extraction-diff (M1.8).
 *
 * Canonical names are `<surface>/<case-id>` verbatim — both segments frozen
 * by golden-format §5. Derivation rules per surface are mechanical and
 * documented in registry/README.md:
 *  - vector sections contribute their case ids verbatim;
 *  - fabric-crypto seal vectors additionally yield their executed round-trip
 *    counterpart `open/seal-<name>` — the harness executes both directions,
 *    so both are canonical conformance tests;
 *  - entity-meta is a snapshot surface: the single canonical test is the
 *    byte-comparison of the served object, named `meta/<entity>`;
 *  - type-mapping cases are contract-canonical even though no harness op
 *    executes them yet — the registry records the namespace honestly.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

interface Entry {
  name: string;
  surface: string;
  kind: string;
  negative: boolean;
}

const manifest = JSON.parse(readFileSync("spec/manifest.json", "utf8")) as {
  surfaces: { surface: string; kind: string; golden: string }[];
};

const entries: Entry[] = [];
const push = (surface: string, kind: string, id: string) => {
  entries.push({
    name: `${surface}/${id}`,
    surface,
    kind,
    negative: id.split("/")[0] === "neg",
  });
};

for (const s of manifest.surfaces) {
  const golden = JSON.parse(readFileSync(s.golden, "utf8")) as Record<string, unknown>;

  if (s.surface === "entity-meta") {
    // snapshot surface — the byte-comparison of the served object is the test
    push(s.surface, s.kind, `meta/${golden.entity}`);
    continue;
  }

  if (s.surface === "fabric-crypto") {
    for (const c of golden.key_derivation as { id: string }[]) push(s.surface, s.kind, c.id);
    for (const c of golden.seal_fixed_iv as { id: string }[]) {
      push(s.surface, s.kind, c.id);
      // the harness executes the round-trip in both directions: the open
      // counterpart is a canonical conformance test of its own
      push(s.surface, s.kind, `open/${c.id.replace("seal/", "seal-")}`);
    }
    for (const c of golden.neg as { id: string }[]) push(s.surface, s.kind, c.id);
    continue;
  }

  if (Array.isArray(golden.cases)) {
    for (const c of golden.cases as { id: string }[]) push(s.surface, s.kind, c.id);
    continue;
  }

  // vector-corpus sections: every array of id-carrying cases contributes
  for (const [key, value] of Object.entries(golden)) {
    if (!Array.isArray(value) || value.length === 0) continue;
    if (typeof value[0] === "object" && value[0] !== null && "id" in value[0]) {
      for (const c of value as { id: string }[]) push(s.surface, s.kind, c.id);
    }
  }
}

entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

mkdirSync("registry", { recursive: true });
const registry = {
  registry_version: 1,
  generated_by: "tools/build-test-registry.ts — machine-generated from the golden corpora declared in spec/manifest.json; never hand-edited",
  naming_contract: "spec/golden-format.md §5 — ids are centrally named, stable, never reused; canonical test name is <surface>/<case-id> verbatim",
  counts: {
    total: entries.length,
    negative: entries.filter((e) => e.negative).length,
  },
  cases: entries,
};
writeFileSync("registry/test-cases.json", JSON.stringify(registry, null, 2) + "\n");

// failure lists are language-owned — seed them once if absent, NEVER overwrite:
// a regenerated empty list would silently erase a language's honest state.
mkdirSync("registry/failure-lists", { recursive: true });
for (const lang of ["py", "cs"]) {
  const p = `registry/failure-lists/${lang}.json`;
  if (!existsSync(p)) {
    writeFileSync(
      p,
      JSON.stringify(
        {
          language: lang,
          contract: "public and shrinking-only — entries may only be removed as conformance improves; adding one requires a root decision recorded in the decision log (DR-3)",
          failures: [],
        },
        null,
        2,
      ) + "\n",
    );
  }
}

console.log(`test-registry built: ${entries.length} canonical tests (${entries.filter((e) => e.negative).length} negative)`);
for (const s of manifest.surfaces) {
  console.log(`  ${s.surface}: ${entries.filter((e) => e.surface === s.surface).length}`);
}
