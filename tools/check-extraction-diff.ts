/**
 * check-extraction-diff — canonical local freshness gate for golden vectors.
 *
 * Re-runs every extractor in place and compares golden bytes before/after.
 * Extraction is a pure function of the LOCAL workspace state (spec/golden-format.md
 * §8): any drift means the committed goldens no longer match what the reference
 * implementation produces HERE — your branches, never a remote version.
 *
 * Drift semantics are self-healing evidence: the tree is left regenerated, so
 * the visible git diff IS the review artifact for the human decision —
 * spec-evolution (commit the re-extraction + bump) vs regression (fix the
 * reference). A consecutive run is the fixed point and exits 0.
 *
 * Exit 0: all surfaces fresh (byte-identical). Exit 1: drift or extractor failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { applyDrift, EMPTY_ALERTS, type AlertsFile } from "./lib/surface-alerts.ts";
import { COVERAGE, EXEMPT } from "./extraction-coverage.ts";


function snapshot(dir: string, base = dir, out = new Map<string, string>()): Map<string, string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      snapshot(full, base, out);
    } else {
      const rel = full.replace(/\\/g, "/");
      out.set(rel, createHash("sha256").update(readFileSync(full)).digest("hex"));
    }
  }
  return out;
}

console.log(`extraction-diff: checking ${COVERAGE.length} surfaces against the local workspace state (${Object.keys(EXEMPT).length} documented exemptions)`);
const before = snapshot("golden");
let failed = false;

// lane orchestration (wave D3-spirit — physics in tools/extraction-coverage.ts):
// W/N/S0 serialize inside themselves, P parallelizes inside itself, the four
// lanes run concurrently. Wall time ~= the slowest lane instead of the sum.
function runOne(surface: string, tool: string): Promise<{ surface: string; tool: string; status: number; out: string }> {
  return new Promise((resolve) => {
    const proc = spawn("bun", [tool], { encoding: "utf8" } as never);
    let out = "";
    proc.stdout?.on("data", (c) => (out += c));
    proc.stderr?.on("data", (c) => (out += c));
    const kill = setTimeout(() => proc.kill("SIGKILL"), 120_000);
    proc.on("close", (code) => {
      clearTimeout(kill);
      resolve({ surface, tool, status: code ?? 1, out });
    });
  });
}

async function runSerial(entries: readonly { surface: string; tool: string }[]) {
  const results = [];
  for (const e of entries) results.push(await runOne(e.surface, e.tool));
  return results;
}

const lanes = {
  S0: COVERAGE.filter((c) => c.lane === "S0"),
  W: COVERAGE.filter((c) => c.lane === "W"),
  N: COVERAGE.filter((c) => c.lane === "N"),
  P: COVERAGE.filter((c) => c.lane === "P"),
};

const laneResults = await Promise.all([
  runSerial(lanes.S0),
  runSerial(lanes.W),
  runSerial(lanes.N),
  Promise.all(lanes.P.map((e) => runOne(e.surface, e.tool))),
]);

for (const r of laneResults.flat()) {
  if (r.status !== 0) {
    failed = true;
    console.error(`extraction-diff: ${r.surface} extractor FAILED (exit ${r.status}) — ${r.tool}`);
    console.error(r.out.slice(0, 800));
  } else {
    console.log(`extraction-diff: ${r.surface} extractor ran clean`);
  }
}

const after = snapshot("golden");
const drifted: string[] = [];
for (const [file, hash] of after) {
  if (before.get(file) !== hash) drifted.push(file);
}
for (const file of before.keys()) {
  if (!after.has(file) && !drifted.includes(file)) drifted.push(`${file} (removed)`);
}

// semantic invariants — meaning beyond bytes (HOTFIX-MIG lesson 2026-12-23):
// the byte-diff can reach a fixed point on insane content (corrupt fixture
// regenerates consistently-corrupt goldens). The invariant checker validates
// that positive cases never refuse — corruption is loud even when byte-stable.
const inv = spawnSync("bun", ["tools/check-semantic-invariants.ts", "golden"], { encoding: "utf8" });
const invOut = `${inv.stdout ?? ""}${inv.stderr ?? ""}`.trim();
const invFailed = (inv.status ?? 1) !== 0;
if (invFailed) {
  console.error("extraction-diff: semantic-invariants FAIL —");
  console.error(invOut);
} else {
  console.log(`extraction-diff: ${invOut.split("\n").pop()}`);
}

if (failed) {
  console.error("extraction-diff: FAIL — extractor failure cannot produce a verdict");
  process.exit(1);
}
if (invFailed) {
  console.error("extraction-diff: FAIL — semantic invariant violations: the golden must never freeze a refusing happy path");
  process.exit(1);
}
if (drifted.length > 0) {
  console.error(`extraction-diff: DRIFT — ${drifted.length} golden file(s) no longer match extraction:`);
  for (const f of drifted) console.error(`  ${f}`);

  // ── surface-alerts write-path (W-ALARM.3, ratified design): the golden drift
  // IS the surface-evolution event — the alert entries are written IN PLACE so
  // the same commit that lands the re-extraction carries the alarm state, zero
  // magic, same author, same reviewable evidence. If the drift is judged a
  // regression and reverted, the alert state reverts with it — correct by
  // construction. The canonical case diff comes from regenerating the test
  // registry (machine-generated per doctrine) and comparing against HEAD.
  try {
    spawnSync("bun", ["tools/build-test-registry.ts"], { encoding: "utf8", timeout: 60_000 });
    const headCases = new Map<string, Set<string>>();
    const curCases = new Map<string, Set<string>>();
    const fill = (json: string, into: Map<string, Set<string>>) => {
      for (const c of (JSON.parse(json) as { cases: { name: string; surface: string }[] }).cases) {
        if (!into.has(c.surface)) into.set(c.surface, new Set());
        into.get(c.surface)!.add(c.name);
      }
    };
    const head = spawnSync("git", ["show", "HEAD:registry/test-cases.json"], { encoding: "utf8" });
    if ((head.status ?? 1) === 0) fill(head.stdout, headCases);
    if (existsSync("registry/test-cases.json")) fill(readFileSync("registry/test-cases.json", "utf8"), curCases);
    const casesDiff: Record<string, { added: string[]; removed: string[] }> = {};
    for (const [surface, names] of curCases) {
      const before = headCases.get(surface) ?? new Set<string>();
      const added = [...names].filter((n) => !before.has(n)).map((n) => n.slice(surface.length + 1));
      const removed = [...before].filter((n) => !names.has(n)).map((n) => n.slice(surface.length + 1));
      if (added.length || removed.length) casesDiff[surface] = { added, removed };
    }
    for (const [surface, before] of headCases) {
      if (!curCases.has(surface)) casesDiff[surface] = { added: [], removed: [...before].map((n) => n.slice(surface.length + 1)) };
    }

    const manifest = JSON.parse(readFileSync("spec/manifest.json", "utf8")) as { surfaces: { surface: string; golden: string }[] };
    const surfaceOf = (goldenFile: string): string | null => {
      let best: string | null = null;
      let bestLen = -1;
      for (const s of manifest.surfaces) {
        const dir = s.golden.slice(0, s.golden.lastIndexOf("/"));
        if ((goldenFile === s.golden || goldenFile.startsWith(`${dir}/`)) && dir.length > bestLen) {
          best = s.surface;
          bestLen = dir.length;
        }
      }
      return best;
    };

    const alertsPath = "registry/surface-alerts.json";
    const current: AlertsFile = existsSync(alertsPath) ? JSON.parse(readFileSync(alertsPath, "utf8")) : structuredClone(EMPTY_ALERTS);
    const next = applyDrift({ alerts: current, driftedFiles: drifted, surfaceOf, casesDiff, now: new Date().toISOString() });
    writeFileSync(alertsPath, `${JSON.stringify(next, null, 2)}\n`);
    const touched = next.alerts.filter((a) => a.status === "awaiting-alignment");
    if (touched.length > 0) {
      console.error("extraction-diff: ⚠ SURFACE ALERTS written to registry/surface-alerts.json — commit them WITH the golden diff:");
      for (const a of touched) {
        console.error(`  ${a.surface}: awaiting-alignment since ${a.first_detected_at}${a.cases_added.length ? ` (+${a.cases_added.length} cases)` : ""}`);
      }
      console.error("extraction-diff: TS release chains DEAD-STOP while any alert is open — alignment is owed by py/cs/rs lanes or a not-owed ratification");
    }
  } catch (e) {
    console.error(`extraction-diff: surface-alerts write-path failed (the drift verdict stands) — ${String(e).slice(0, 200)}`);
  }

  console.error("extraction-diff: tree left regenerated — review the git diff, decide spec-evolution vs regression, commit the decision");
  process.exit(1);
}
console.log(`extraction-diff: fresh — all golden files byte-identical across ${COVERAGE.length} gated surfaces`);
process.exit(0);
