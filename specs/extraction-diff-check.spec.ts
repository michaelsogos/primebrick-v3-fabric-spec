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
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";

const TOOL = "tools/check-extraction-diff.ts";
const GOLDEN = "golden/ext-json/vectors.json";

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
  });

  it("negative proof: one corrupted byte → exit 1 naming the file, self-healed byte-exact", () => {
    const original = readFileSync(GOLDEN, "utf8");
    writeFileSync(GOLDEN, original.slice(0, 100) + " " + original.slice(100));
    try {
      const r = runCheck();
      expect(r.status, r.out.slice(0, 600)).toBe(1);
      expect(r.out).toContain(GOLDEN);
      // self-healing: the run itself regenerated the file byte-exact
      expect(readFileSync(GOLDEN, "utf8")).toBe(original);
    } finally {
      // belt-and-braces: never leave the corpus corrupted if assertions throw
      if (readFileSync(GOLDEN, "utf8") !== original) writeFileSync(GOLDEN, original);
    }
  });

  it("fixed point: a consecutive run exits 0", () => {
    const r = runCheck();
    expect(r.status, r.out.slice(0, 600)).toBe(0);
  });

  it("extractor failure cannot pass silently: exit non-zero when a tool is missing", () => {
    renameSync("tools/extract-crypto.ts", "tools/extract-crypto.ts.moved");
    try {
      const r = runCheck();
      expect(r.status, r.out.slice(0, 600)).not.toBe(0);
      expect(r.out).toMatch(/extract-crypto|error|fail/i);
    } finally {
      renameSync("tools/extract-crypto.ts.moved", "tools/extract-crypto.ts");
    }
  });
});
