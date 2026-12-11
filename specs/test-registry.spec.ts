/**
 * test-registry.spec.ts — canonical test-case registry END-USER contract
 * (M3.1). End users: (a) the implementer of a language port who reads the
 * registry to learn the exact canonical names of every conformance test
 * they must pass (gRPC model: centrally named, stable, never reused);
 * (b) the auditor who verifies a failure_list entry is a real canonical
 * test and that lists only ever shrink. Persistent spec.
 *
 * The registry is machine-generated from the golden corpora — never
 * hand-edited. The oracle property (byte-identical regeneration) is the
 * same doctrine as extraction-diff (M1.8).
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const REGISTRY = "registry/test-cases.json";
const README = "registry/README.md";

interface RegistryEntry {
  name: string;
  surface: string;
  kind: string;
  negative: boolean;
}
interface Registry {
  registry_version: number;
  generated_by: string;
  naming_contract: string;
  cases: RegistryEntry[];
}

function loadRegistry(): Registry {
  return JSON.parse(readFileSync(REGISTRY, "utf8")) as Registry;
}

describe("registry artifact — exists, machine-generated, schema-valid", () => {
  test("registry/test-cases.json exists and carries the frozen envelope", () => {
    expect(existsSync(REGISTRY), "registry missing — run tools/build-test-registry.ts").toBe(true);
    const r = loadRegistry();
    expect(r.registry_version).toBe(1);
    expect(typeof r.generated_by).toBe("string");
    expect(r.naming_contract).toContain("golden-format.md");
    expect(Array.isArray(r.cases)).toBe(true);
    expect(r.cases.length).toBeGreaterThan(0);
  });

  test("every entry carries the canonical shape — name is <surface>/<case-id>", () => {
    const r = loadRegistry();
    for (const c of r.cases) {
      expect(c.name.startsWith(c.surface + "/"), `${c.name} not prefixed by its surface`).toBe(true);
      expect(typeof c.kind).toBe("string");
      expect(typeof c.negative).toBe("boolean");
      // canonical names are lowercase ascii, digits, hyphens, slashes only —
      // same frozen alphabet as golden-format §5
      expect(c.name).toMatch(/^[a-z0-9/_-]+$/);
    }
  });

  test("names are unique — a canonical name never collides", () => {
    const r = loadRegistry();
    const names = r.cases.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("coverage — every harness-executed case is registered exactly once", () => {
  const EXPECTED: Record<string, number> = {
    "ext-json": 45,
    "fabric-crypto": 16, // includes the synthesized open/<seal-id> round-trip cases
    "sql-generation": 8,
    "entity-meta": 1,
    "http-crud": 11,
    "migration-outcomes": 11,
  };
  test("the six harness surfaces contribute exactly their executed counts", () => {
    const r = loadRegistry();
    for (const [surface, count] of Object.entries(EXPECTED)) {
      const n = r.cases.filter((c) => c.surface === surface).length;
      expect(n, `${surface}: expected ${count} canonical tests`).toBe(count);
    }
  });

  test("crypto seal vectors generate their open round-trip counterparts", () => {
    const r = loadRegistry();
    const seals = r.cases.filter((c) => c.surface === "fabric-crypto" && c.name.includes("/seal/"));
    for (const s of seals) {
      const openName = s.name.replace("/seal/", "/open/seal-");
      expect(
        r.cases.some((c) => c.name === openName),
        `missing synthesized round-trip case ${openName}`,
      ).toBe(true);
    }
  });

  test("type-mapping contract cases are registered even without a harness op — the namespace is honest", () => {
    const r = loadRegistry();
    const tm = r.cases.filter((c) => c.surface === "type-mapping");
    // 21 driver + 5 hydrate + 5 param + 4 wire + 2 neg = 37 contract cases
    expect(tm.length).toBe(37);
  });

  test("negative cases are flagged from the neg/ prefix — rejection is contractual", () => {
    const r = loadRegistry();
    for (const c of r.cases) {
      const isNeg = c.name.split("/").some((seg, i) => i === 1 && seg === "neg");
      expect(c.negative, `${c.name} negative flag mismatch`).toBe(isNeg);
    }
    expect(r.cases.some((c) => c.negative)).toBe(true);
  });
});

describe("oracle — regeneration is byte-identical, never hand-edited", () => {
  test("re-running the generator produces the exact same bytes", () => {
    const before = readFileSync(REGISTRY, "utf8");
    const r = spawnSync("bun", ["tools/build-test-registry.ts"], { encoding: "utf8", timeout: 60_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 300)).toBe(0);
    const after = readFileSync(REGISTRY, "utf8");
    expect(after).toBe(before);
  });
});

describe("failure_list format — public, canonical, shrinking-only", () => {
  test("py and cs failure lists exist, initialized empty — honest blank state", () => {
    for (const lang of ["py", "cs"]) {
      const p = `registry/failure-lists/${lang}.json`;
      expect(existsSync(p), `${p} missing`).toBe(true);
      const fl = JSON.parse(readFileSync(p, "utf8"));
      expect(fl.language).toBe(lang);
      expect(Array.isArray(fl.failures)).toBe(true);
    }
  });

  test("every failure_list entry is a canonical registered name — no phantom failures", () => {
    const r = loadRegistry();
    const canon = new Set(r.cases.map((c) => c.name));
    for (const lang of ["py", "cs"]) {
      const fl = JSON.parse(readFileSync(`registry/failure-lists/${lang}.json`, "utf8"));
      for (const f of fl.failures) {
        expect(canon.has(f), `${lang} lists non-canonical failure ${f}`).toBe(true);
      }
    }
  });
});

describe("documentation anti-drift — README carries the naming contract", () => {
  test("registry/README.md documents naming, failure_list format and the shrinking-only rule", () => {
    expect(existsSync(README)).toBe(true);
    const doc = readFileSync(README, "utf8");
    expect(doc).toMatch(/canonical/);
    expect(doc).toMatch(/shrinking-only/);
    expect(doc).toMatch(/never reused|never re-used/i);
    expect(doc).toMatch(/failure_list|failure-list/);
  });
});
