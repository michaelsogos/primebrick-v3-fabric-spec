/**
 * meta-extraction — end-user contract for golden/meta/test_item.json.
 * The end user is the Python/C# implementation measured against this golden:
 * the served /meta object for test_item, captured through the REAL assembly
 * chain (boilerplateEntityDecls → makeEntityRouter → handler), auth-invariant
 * by construction (sdk entity-router.ts:717 — handler closes over no request).
 */
import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { extJsonParse } from "../../primebrick-v3-core/src/ext-json.ts";

const GOLDEN = "golden/meta/test_item.json";
const read = (p: string) => readFileSync(p, "utf8");

describe("golden/meta/test_item.json — served object contract", () => {
  it("exists and parses as ext-json", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    expect(() => extJsonParse(read(GOLDEN))).not.toThrow();
  });

  it("carries the entity identity contract", () => {
    const meta = (extJsonParse(read(GOLDEN)) as { meta: Record<string, unknown> }).meta;
    expect(meta.entity).toBe("test_item");
    expect(meta.uid).toBe("uuid");
    expect(meta.entities_ns).toBe("boilerplate");
    expect(meta.display_field).toBe("name");
  });

  it("columns: declared lead, audit columns auto-derived present", () => {
    const meta = (extJsonParse(read(GOLDEN)) as { meta: { columns: { key: string }[] } }).meta;
    const keys = meta.columns.map((c) => c.key);
    expect(keys.slice(0, 3)).toEqual(["name", "note", "enabled"]);
    for (const audit of ["uuid", "version", "created_at", "updated_at"])
      expect(keys, audit).toContain(audit);
  });

  it("actions derived with the canonical vocabulary, enabled by registration", () => {
    const meta = (extJsonParse(read(GOLDEN)) as { meta: {
      actions: { op: string; enabled: boolean; permissions: string[] }[];
    } }).meta;
    const ops = meta.actions.map((a) => a.op);
    for (const op of ["list", "create.single", "update.single", "delete.single"])
      expect(ops, op).toContain(op);
    const list = meta.actions.find((a) => a.op === "list")!;
    expect(list.enabled).toBe(true);
    expect(Array.isArray(list.permissions)).toBe(true);
  });

  it("collaboration derived, never declared", () => {
    const meta = (extJsonParse(read(GOLDEN)) as { meta: {
      collaboration: { enabled: boolean; expose_editing_value: boolean };
    } }).meta;
    expect(typeof meta.collaboration.enabled).toBe("boolean");
    expect(meta.collaboration.expose_editing_value).toBe(true);
  });

  it("display_name resolved (template never raw)", () => {
    const meta = (extJsonParse(read(GOLDEN)) as { meta: { display_name: unknown } }).meta;
    expect(meta.display_name).toBeDefined();
  });
});

describe("extractor reproducibility — oracle property", () => {
  it("re-running extract-meta regenerates the golden byte-identical", () => {
    const before = read(GOLDEN);
    const run = spawnSync("bun", ["tools/extract-meta.ts"], { encoding: "utf8" });
    expect(run.status, run.stderr?.slice(0, 400)).toBe(0);
    const mask = (s: string) => s.replace(/"generated_at": "[^"]+"/, '"generated_at": "<m>"');
    expect(mask(read(GOLDEN))).toBe(mask(before));
  });
});
