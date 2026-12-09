/**
 * repo-governance — end-user contract for the fabric-spec repository.
 * The end user is the developer/agent who clones this repo: governance docs
 * exist and tell the truth, golden artifacts are present, extractors are
 * byte-reproducible oracles, gitflow enforcement is physically active.
 * Persistent spec — never a throwaway probe (docs/ai/workflow.md).
 */
import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const read = (p: string) => readFileSync(p, "utf8");

describe("governance docs exist and carry the mandatory sections", () => {
  it("AGENTS.md exists with the primebrick doctrine sections", () => {
    expect(existsSync("AGENTS.md")).toBe(true);
    const a = read("AGENTS.md");
    expect(a).toContain("Documentation is the contract");
    expect(a).toMatch(/commit cadence|COMMIT CADENCE/i);
    expect(a).toContain("GitFlow");
    expect(a).toContain("docs/gitflow.md");
  });
  it("canonical ai docs exist", () => {
    for (const f of [
      "docs/gitflow.md",
      "docs/ai/workflow.md",
      "docs/ai/commit-verification.md",
      "docs/ai/temp-files.md",
      "docs/ai/file-operations.md",
      "docs/ai/always-check-rules-first.md",
      "docs/ai/enforcement-over-verification.md",
      "docs/ai/package-versioning.md",
      "docs/ai/dev-server.md",
      "docs/ai/README.md",
    ]) expect(existsSync(f), f).toBe(true);
  });
  it(".devin/rules pointers exist and never point at missing canonical docs", () => {
    const rules = readdirSync(".devin/rules").filter((f) => f.endsWith(".md"));
    expect(rules.length).toBeGreaterThanOrEqual(5);
    for (const r of rules) {
      const body = read(`.devin/rules/${r}`);
      const targets = [...body.matchAll(/docs\/ai\/[\w-]+\.md/g)].map((m) => m[0]);
      expect(targets.length, `${r} cites no canonical doc`).toBeGreaterThanOrEqual(1);
      for (const t of targets) expect(existsSync(t), `${r} → broken pointer ${t}`).toBe(true);
    }
  });
  it("README explains what the repo is", () => {
    expect(existsSync("README.md")).toBe(true);
    expect(read("README.md")).toMatch(/language-neutral/i);
  });
});

describe("golden artifacts present and complete", () => {
  it("ext-json vectors: 20 ser + 15 des + 10 neg", () => {
    const v = JSON.parse(read("golden/ext-json/vectors.json"));
    expect(v.ser).toHaveLength(20);
    expect(v.des).toHaveLength(15);
    expect(v.neg).toHaveLength(10);
  });
  it("crypto vectors: derivations + seal + negatives", () => {
    const v = JSON.parse(read("golden/crypto/vectors.json"));
    expect(v.key_derivation.length).toBeGreaterThanOrEqual(3);
    expect(v.seal_fixed_iv.length).toBeGreaterThanOrEqual(5);
    expect(v.neg.length).toBeGreaterThanOrEqual(3);
  });
});

describe("extractors are byte-reproducible oracles", () => {
  for (const [name, tool, golden] of [
    ["ext-json", "tools/extract-ext-json.ts", "golden/ext-json/vectors.json"],
    ["crypto", "tools/extract-crypto.ts", "golden/crypto/vectors.json"],
  ] as const) {
    it(`${name}: re-running the extractor regenerates the committed golden byte-identical`, () => {
      const before = read(golden);
      const run = spawnSync("bun", [tool], { encoding: "utf8" });
      expect(run.status, `${tool} exited ${run.status}: ${run.stderr?.slice(0, 300)}`).toBe(0);
      // generated_at is the only legitimately volatile field — compare with it masked
      const mask = (s: string) => s.replace(/"generated_at": "[^"]+"/, '"generated_at": "<masked>"');
      expect(mask(read(golden))).toBe(mask(before));
    });
  }
});

describe("package hygiene", () => {
  it("package.json exists with zero version ranges", () => {
    expect(existsSync("package.json")).toBe(true);
    const pkg = JSON.parse(read("package.json"));
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [name, v] of Object.entries(all))
      expect(v as string, `${name}@${v}`).not.toMatch(/^[\^~*]|^>=|latest/);
  });
});

describe("gitflow enforcement is physically active", () => {
  it("gitflow audit exits 0", () => {
    const run = spawnSync("bun", ["../primebrick-v3-sdk/tools/gitflow.ts", "audit"], { encoding: "utf8" });
    expect(run.status, (run.stdout + run.stderr).slice(0, 500)).toBe(0);
  });
  it("core.hooksPath wired to the shared governed hooks", () => {
    const run = spawnSync("git", ["config", "core.hooksPath"], { encoding: "utf8" });
    expect(run.stdout.trim()).toContain("githooks");
  });
});
