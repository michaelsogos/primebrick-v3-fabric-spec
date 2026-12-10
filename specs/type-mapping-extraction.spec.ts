/** type-mapping extraction — end-user contract for the polyglot implementer. */
import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const GOLDEN = "golden/type-mapping/vectors.json";
const read = (p: string) => readFileSync(p, "utf8");
const golden = () => JSON.parse(read(GOLDEN));
const byId = (arr: { id: string }[], id: string) => arr.find((c) => c.id === id);

describe("golden/type-mapping/vectors.json — polyglot conversion contract", () => {
  it("exists, carries the frozen envelope, and is registered with truthful counts", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const g = golden();
    expect(g.surface).toBe("type-mapping");
    expect(g.version).toBe(1);
    expect(g.generated_by).toContain("extract-type-mapping");
    const m = JSON.parse(read("spec/manifest.json"));
    const s = m.surfaces.find((x: { surface: string }) => x.surface === "type-mapping");
    expect(s).toBeDefined();
    expect(s.kind).toBe("vector-corpus");
    for (const sec of ["driver", "hydrate", "param", "wire", "neg"])
      expect(s.counts[sec]).toBe(g[sec].length);
  });

  it("covers every pg family needed by implementers, including fixed arrays", () => {
    const g = golden();
    const pgTypes = new Set(g.driver.map((c: { pg_type: string }) => c.pg_type));
    for (const t of ["int8","int4","int2","float8","float4","numeric","boolean","text","uuid","date","time","timestamptz","timestamp","jsonb","json","bytea","vector","text[]","int8[]","numeric[]"])
      expect(pgTypes, t).toContain(t);
  });

  it("captures the contractual conversion behaviors explicitly", () => {
    const g = golden();
    expect(byId(g.driver, "driver/int8-huge").expect).toEqual({ k: "bigint", v: "9007199254740993123" });
    expect(byId(g.driver, "driver/numeric-scale").expect).toEqual({ k: "string", v: "12.3400" });
    expect(byId(g.driver, "driver/date-plain").expect).toEqual({ k: "string", v: "2025-03-15" });
    expect(byId(g.driver, "driver/uuid-plain").expect).toEqual({ k: "string", v: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11" });
    expect(byId(g.driver, "driver/jsonb-bigint-precision-loss").expect).toEqual({
      k: "object", v: { v: { k: "number", v: 9007199254740992 } },
    });
    expect(byId(g.driver, "driver/int8-array").expect.k).toBe("array");
    expect(byId(g.driver, "driver/int8-array").expect.v[0].k).toBe("bigint");
    expect(byId(g.driver, "driver/numeric-array").expect.v[0]).toEqual({ k: "string", v: "1.10" });
    expect(byId(g.param, "param/decimal-scale").expect).toEqual({ k: "string", v: "12.3400" });
    expect(byId(g.param, "param/numeric-array-decimal").expect).toEqual({ k: "array", v: [{ k: "string", v: "1.10" }] });
    expect(byId(g.wire, "wire/decimal-self-describing").expect).toEqual({ k: "string", v: "12.3400d" });
    expect(byId(g.hydrate, "hydrate/vector").expect).toEqual({ k: "vector", v: [1.5, 2.5] });
    expect(byId(g.wire, "wire/vector-erased-array").expect).toEqual({
      k: "array", v: [{ k: "number", v: 1.5 }, { k: "number", v: 2.5 }],
    });
    expect(byId(g.wire, "wire/string-collision-not-decimal").expect).toEqual({ k: "string", v: "12.3400d" });
    expect(byId(g.wire, "wire/bytea-degraded-object").expect.k).toBe("object");
  });

  it("captures negative decimal cases", () => {
    const ids = golden().neg.map((c: { id: string }) => c.id);
    expect(ids).toContain("neg/decimal-nan");
    expect(ids).toContain("neg/decimal-infinity");
  });

  it("documents the extended descriptor kinds and bumps ext-json additively", () => {
    const proto = read("harness/testee-protocol.md");
    for (const k of ["decimal", "instant", "vector", "bytea"]) expect(proto).toContain(`\`${k}\``);
    expect(read("spec/ext-json.md")).toContain("Specification version: 0.2.0");
  });

  it("oracle: re-running extraction regenerates the golden byte-identical", () => {
    const before = read(GOLDEN);
    const run = spawnSync("bun", ["tools/extract-type-mapping.ts"], { encoding: "utf8" });
    expect(run.status, run.stderr?.slice(0, 400)).toBe(0);
    expect(read(GOLDEN)).toBe(before);
  });
});
