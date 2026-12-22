/**
 * check-semantic-invariants — the extraction sanity gate.
 *
 * Born from the 2026-12-23 migrations-fixture corruption (HOTFIX-MIG ledger):
 * the extraction freshness gate verifies BYTES, never meaning — a fixture
 * silently writing empty manifests regenerated the golden into a platform
 * that could never migrate, and the byte-diff machinery accepted it as a
 * fixed point. The corruption signature was architectural: cases that MUST
 * return successfully (the happy path) carried thrown outcomes.
 *
 * This checker validates MEANING, per the authored closed-world declaration
 * spec/extraction-invariants.json:
 *
 *   - every vectors.json golden surface must be declared in `surfaces` or
 *     exempted in `exempt` WITH REASON — undeclared is a loud failure,
 *     never a silent skip (new surfaces force a conscious classification);
 *   - in declared surfaces every case outcome carries a `kind`; positive
 *     cases (all ids not in non_positive_ids) must carry a positive_kind
 *     value — a positive case refusing means either the extraction
 *     environment is corrupt or the reference broke: either way the golden
 *     must never freeze it silently;
 *   - non_positive_ids are verified BIDIRECTIONALLY — they must exist in
 *     the golden and must NOT carry positive kind (a negative case turning
 *     positive means the refusal channel broke);
 *   - cases not listed are positive BY DEFAULT — the failure direction is
 *     safe: a new negative case that nobody classified produces a thrown
 *     outcome, which violates the positive invariant loudly and forces the
 *     classification. Never silent green.
 *
 * Usage: bun tools/check-semantic-invariants.ts [golden-dir]   (default: golden)
 * Exit 0: all declared surfaces sane. Exit 1: any violation — the golden
 * must never be committed in this state.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const goldenDir = process.argv[2] ?? "golden";

interface Decl {
  surfaces: Record<string, { positive_kind: string[]; non_positive_ids: string[] }>;
  exempt: Record<string, string>;
}

const declPath = join(import.meta.dir, "..", "spec", "extraction-invariants.json");
if (!existsSync(declPath)) {
  console.error(`semantic-invariants: declaration missing — ${declPath}`);
  process.exit(1);
}
const decl = JSON.parse(readFileSync(declPath, "utf8")) as Decl;

const violations: string[] = [];
const seenDeclared = new Set<string>();
let declaredChecked = 0;
let casesChecked = 0;
const exemptSeen: string[] = [];

const dirs = readdirSync(goldenDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

for (const dir of dirs) {
  const vectorsPath = join(goldenDir, dir, "vectors.json");
  if (!existsSync(vectorsPath)) continue; // single-document goldens (meta/test_item.json) — exempt-listed surfaces
  const golden = JSON.parse(readFileSync(vectorsPath, "utf8")) as {
    surface?: string;
    cases?: { id: string; outcome?: Record<string, unknown> }[];
  };
  const surface = golden.surface ?? dir;

  if (decl.exempt[surface]) {
    exemptSeen.push(surface);
    continue;
  }
  const rule = decl.surfaces[surface];
  if (!rule) {
    violations.push(`${surface}: NOT DECLARED in spec/extraction-invariants.json — closed-world violation: classify the surface or exempt it with reason`);
    continue;
  }
  declaredChecked++;
  seenDeclared.add(surface);

  const cases = Array.isArray(golden.cases) ? golden.cases : [];
  const ids = new Set(cases.map((c) => c.id));

  for (const c of cases) {
    casesChecked++;
    const kind = c.outcome?.kind;
    if (typeof kind !== "string") {
      violations.push(`${surface}/${c.id}: outcome carries no kind vocabulary in a kind-declared surface — schema drift or wrong surface classification`);
      continue;
    }
    const expectNonPositive = rule.non_positive_ids.includes(c.id);
    const isPositive = rule.positive_kind.includes(kind);
    if (!expectNonPositive && !isPositive) {
      violations.push(
        `${surface}/${c.id}: POSITIVE case carries outcome kind '${kind}' (positive requires ${rule.positive_kind.join("/")}) — the happy path refuses: extraction environment corrupt or reference broken, never freeze this silently`,
      );
    }
    if (expectNonPositive && isPositive) {
      violations.push(
        `${surface}/${c.id}: declared non-positive but outcome kind '${kind}' IS positive — the refusal channel broke or the declaration is stale`,
      );
    }
  }

  for (const np of rule.non_positive_ids) {
    if (!ids.has(np)) {
      violations.push(`${surface}: non_positive_ids entry '${np}' does not exist in the golden — stale declaration, prune or re-classify`);
    }
  }
}

// closed-world reverse: declared surfaces never seen in the scan are stale entries
for (const surface of Object.keys(decl.surfaces)) {
  if (!seenDeclared.has(surface)) {
    violations.push(`${surface}: declared in extraction-invariants.json but no golden found — stale declaration`);
  }
}
const undeclaredNotes = exemptSeen.length;

if (violations.length > 0) {
  console.error(`semantic-invariants: FAIL — ${violations.length} violation(s):`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(
  `semantic-invariants: sane — ${declaredChecked} declared surfaces, ${casesChecked} cases verified positive-shaped; ${undeclaredNotes} exempt surfaces skipped with documented reason`,
);
process.exit(0);
