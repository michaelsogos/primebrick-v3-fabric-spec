/**
 * surface-alerts — the pure core of the conformance-drift alarm registry
 * (W-ALARM.3, ratified design: arch-polyglot-python-microservices.md W-ALARM.2).
 *
 * The registry `registry/surface-alerts.json` is machine-maintained, never
 * hand-edited — same doctrine as the compliance matrix. This module is the
 * ONLY writer of its semantics: extraction (drift → entries born/refreshed),
 * build-compliance (measurement → entries align), release-chain (human
 * override → ledgered). Pure functions in, new state out — zero I/O beyond
 * the load/save helpers, so the spec can measure every verdict exactly.
 *
 * Semantics ratified by the user (2026-12-28):
 *  - an entry is awaiting-alignment until the fresh matrix measures the
 *    surface green for EVERY language (py/cs/rs) — or the language carries
 *    a ratified `not-owed` expectation;
 *  - `designed-red` NEVER clears an alert: the ratification covered the
 *    cases that existed when it was written — golden evolution means new
 *    cases nobody ratified;
 *  - re-drift of the same surface refreshes ONE entry (never duplicates):
 *    first_detected_at is memory, last_detected_at is freshness.
 */

export interface AlertEntry {
  surface: string;
  first_detected_at: string;
  last_detected_at: string;
  golden_files: string[];
  cases_added: string[];
  cases_removed: string[];
  status: "awaiting-alignment" | "aligned";
  aligned_at: string | null;
}

export interface AlertsFile {
  version: 1;
  semantics: string;
  alerts: AlertEntry[];
  overrides: { at: string; actor: string; note: string }[];
}

export const EMPTY_ALERTS: AlertsFile = {
  version: 1,
  semantics:
    "Machine-maintained conformance-drift alarm registry (W-ALARM.3). Entries are born when extraction " +
    "drift regenerates a surface's golden corpus, refresh on re-drift (never duplicate), and clear to " +
    "aligned only when the fresh compliance matrix measures the surface green for every language (py/cs/rs) " +
    "or the language carries a ratified not-owed expectation. designed-red NEVER clears — the ratification " +
    "covered the cases that existed when written, never the evolved corpus. overrides records every " +
    "--force-drift-acknowledged release — a human act, visible forever, never silent.",
  alerts: [],
  overrides: [],
};

export function applyDrift(args: {
  alerts: AlertsFile;
  driftedFiles: string[];
  surfaceOf: (goldenFile: string) => string | null;
  casesDiff: Record<string, { added: string[]; removed: string[] }>;
  now: string;
}): AlertsFile {
  const { alerts, driftedFiles, surfaceOf, casesDiff, now } = args;
  const bySurface = new Map<string, string[]>();
  for (const f of driftedFiles) {
    const clean = f.replace(/ \(removed\)$/, "");
    const surface = surfaceOf(clean);
    if (!surface) continue;
    if (!bySurface.has(surface)) bySurface.set(surface, []);
    if (!bySurface.get(surface)!.includes(clean)) bySurface.get(surface)!.push(clean);
  }
  const out: AlertsFile = { ...alerts, alerts: alerts.alerts.map((a) => ({ ...a })), overrides: [...alerts.overrides] };
  for (const [surface, files] of bySurface) {
    const diff = casesDiff[surface] ?? { added: [], removed: [] };
    const existing = out.alerts.find((a) => a.surface === surface);
    if (existing) {
      existing.last_detected_at = now;
      existing.golden_files = [...new Set([...existing.golden_files, ...files])];
      existing.cases_added = [...new Set([...existing.cases_added, ...diff.added])];
      existing.cases_removed = [...new Set([...existing.cases_removed, ...diff.removed])];
      // a fresh evolution of an already-aligned surface REOPENS it — alignment
      // was measured against the old corpus, never the new one
      if (existing.status === "aligned") {
        existing.status = "awaiting-alignment";
        existing.aligned_at = null;
      }
    } else {
      out.alerts.push({
        surface,
        first_detected_at: now,
        last_detected_at: now,
        golden_files: [...files],
        cases_added: [...diff.added],
        cases_removed: [...diff.removed],
        status: "awaiting-alignment",
        aligned_at: null,
      });
    }
  }
  return out;
}

export function applyMeasurements(args: {
  alerts: AlertsFile;
  green: Record<string, string[]>;
  languages: string[];
  expectations: {
    languages: Record<string, { surfaces: Record<string, { verdict: string }> }>;
  };
  now: string;
}): AlertsFile {
  const { alerts, green, languages, expectations, now } = args;
  const out: AlertsFile = { ...alerts, alerts: alerts.alerts.map((a) => ({ ...a })), overrides: [...alerts.overrides] };
  for (const entry of out.alerts) {
    if (entry.status !== "awaiting-alignment") continue;
    const greens = new Set(green[entry.surface] ?? []);
    const satisfied = languages.every((lang) => {
      const verdict = expectations.languages[lang]?.surfaces?.[entry.surface]?.verdict;
      // designed-red BLOCKS even when measured green: the expectation flip is
      // the governance record of the wave landing — clearing without it would
      // let the oracle start failing with no governance act recorded. The wave
      // lands → the lane flips the expectation AND the matrix regenerates →
      // the alert clears in that same pass, governance intact.
      if (verdict === "designed-red") return false;
      if (greens.has(lang)) return true;
      // not-owed is a governance declaration that the surface is never owed
      // by this language — it satisfies alignment.
      return verdict === "not-owed";
    });
    if (satisfied) {
      entry.status = "aligned";
      entry.aligned_at = now;
    }
  }
  return out;
}

export function recordOverride(args: { alerts: AlertsFile; actor: string; note: string; now: string }): AlertsFile {
  const out: AlertsFile = { ...args.alerts, alerts: args.alerts.map((a) => ({ ...a })), overrides: [...args.alerts.overrides] };
  out.overrides.push({ at: args.now, actor: args.actor, note: args.note });
  return out;
}

export function openAlerts(alerts: AlertsFile): AlertEntry[] {
  return alerts.alerts.filter((a) => a.status === "awaiting-alignment");
}
