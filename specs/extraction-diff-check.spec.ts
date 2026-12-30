/**
 * extraction-diff check — end-user contract for the local freshness gate.
 * The end user is the developer working in this workspace: goldens must be
 * byte-identical to what the extractors produce from the CURRENT local state
 * of the reference implementation — your branches, never a remote version.
 * The check is self-healing evidence: a drifted tree is left regenerated so
 * the human reviews the real diff (spec-evolution vs regression).
 * Persistent spec — never a throwaway probe (docs/ai/workflow.md).
 */
import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";

const TOOL = "tools/check-extraction-diff.ts";
const GOLDEN = "golden/ext-json/vectors.json";
const ALERTS = "registry/surface-alerts.json";

// module-level memory across the ordered tests: the negative proof snapshots
// the alerts registry before corrupting, the zero-residue test verifies
// byte-identity after — the end-user contract is "a suite run leaves the
// world exactly as it found it": a drift that never existed must never
// dead-stop a release chain.
let alertsSnapshot: string | null = null;

function runCheck(): { status: number; out: string } {
  const r = spawnSync("bun", [TOOL], { encoding: "utf8", timeout: 120_000 });
  return { status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

describe("extraction-diff check — canonical local freshness gate", () => {
  it("tool exists and package.json wires extract:meta, check:extraction, build", () => {
    expect(existsSync(TOOL)).toBe(true);
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["extract:meta"]).toBe("bun tools/extract-meta.ts");
    expect(pkg.scripts["extract:sql"]).toBe("bun tools/extract-sql.ts");
    expect(pkg.scripts["check:extraction"]).toBe("bun tools/check-extraction-diff.ts");
    expect(pkg.scripts.build).toContain("check-extraction-diff");
  });

  it("clean state: exit 0 and output declares all five surfaces fresh", () => {
    const r = runCheck();
    expect(r.status, r.out.slice(0, 600)).toBe(0);
    for (const surface of ["ext-json", "crypto", "meta", "type-mapping", "sql"]) {
      expect(r.out).toContain(surface);
    }
    expect(r.out).toMatch(/fresh|byte-identical/i);
  }, 60_000);

  it("negative proof: one corrupted byte → exit 1 naming the file, self-healed byte-exact, alarm born end-to-end", () => {
    const original = readFileSync(GOLDEN, "utf8");
    alertsSnapshot = existsSync(ALERTS) ? readFileSync(ALERTS, "utf8") : null;
    writeFileSync(GOLDEN, original.slice(0, 100) + " " + original.slice(100));
    try {
      const r = runCheck();
      expect(r.status, r.out.slice(0, 600)).toBe(1);
      expect(r.out).toContain(GOLDEN);
      // self-healing: the run itself regenerated the file byte-exact
      expect(readFileSync(GOLDEN, "utf8")).toBe(original);
      // the alarm machine end-to-end, never verified before: the drift run
      // MUST have written the awaiting-alignment entry for ext-json — the
      // spurious-birth signature (empty cases) is the honest shape here,
      // a one-byte corruption carries no case-level diff.
      const written = JSON.parse(readFileSync(ALERTS, "utf8")) as {
        alerts: { surface: string; status: string; golden_files: string[] }[];
      };
      const entry = written.alerts.find((a) => a.surface === "ext-json");
      expect(entry, "the drift run wrote no ext-json alert — the alarm machine is blind").toBeDefined();
      expect(entry!.status).toBe("awaiting-alignment");
      expect(entry!.golden_files).toContain(GOLDEN);
    } finally {
      // belt-and-braces: never leave the corpus corrupted if assertions throw
      if (readFileSync(GOLDEN, "utf8") !== original) writeFileSync(GOLDEN, original);
      // zero residue: the alert entry born inside this run is the machine
      // working as designed — but it is residue of a DELIBERATE corruption,
      // never a real drift, and a lingering awaiting-alignment entry
      // dead-stops the release chain on a drift that never existed.
      // The registry goes back byte-exact as found.
      if (alertsSnapshot === null) {
        if (existsSync(ALERTS)) unlinkSync(ALERTS);
      } else if (!existsSync(ALERTS) || readFileSync(ALERTS, "utf8") !== alertsSnapshot) {
        writeFileSync(ALERTS, alertsSnapshot);
      }
    }
  }, 60_000);

  it("zero residue: the negative proof leaves the alerts registry exactly as found", () => {
    if (alertsSnapshot === null) {
      expect(existsSync(ALERTS)).toBe(false);
    } else {
      expect(readFileSync(ALERTS, "utf8")).toBe(alertsSnapshot);
    }
  });

  it("fixed point: a consecutive run exits 0", () => {
    const r = runCheck();
    expect(r.status, r.out.slice(0, 600)).toBe(0);
  }, 60_000);

  it("extractor failure cannot pass silently: exit non-zero when a tool is missing", () => {
    renameSync("tools/extract-crypto.ts", "tools/extract-crypto.ts.moved");
    try {
      const r = runCheck();
      expect(r.status, r.out.slice(0, 600)).not.toBe(0);
      expect(r.out).toMatch(/extract-crypto|error|fail/i);
    } finally {
      renameSync("tools/extract-crypto.ts.moved", "tools/extract-crypto.ts");
    }
  }, 60_000);
});
