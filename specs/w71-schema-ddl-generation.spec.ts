/**
 * w71-schema-ddl-generation.spec.ts — END-USER contract of the W7.1 wave
 * (plan arch-polyglot-python-microservices.md §13.108).
 *
 * The end user is every lane reading the tribunal scoreboard, the python
 * implementer, and — most directly — anyone trusting that an entity
 * declaration becomes correct SQL in the database. Until this wave the
 * meta-derivation census measured the intermediate artifact and the W6.5
 * end-to-end proof verified the chain once, in-session. This wave makes the
 * DDL emission a PERMANENT censused surface of the tribunal: given the
 * language-neutral declarations, the exact SQL patch bytes are the contract.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 8 creation-plane cases, extraction-generated;
 *  2. the frozen outcomes carry the real DDL facts (partition wiring, audit
 *     artifact, pii extension, inline FKs, defaults) — never hand-written;
 *  3. volatile content (generatedAt) is normalized — extraction is byte-stable;
 *  4. the ts reference is measured green on all 8;
 *  5. python is measured on the same census — frontier public;
 *  6. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/schema-ddl-generation/vectors.json", "utf8"));
const W71_IDS = [
  "create/plain-columns-type-inventory",
  "create/defaults-family",
  "create/unique-singles-and-groups",
  "create/indexes-class-and-column",
  "create/partition-retention-partman",
  "create/audit-trail-artifact",
  "create/foreign-keys-inline",
  "create/field-secured-pii-extension",
];

describe("W7.1 — schema-ddl-generation is a permanent censused surface", () => {
  test("the golden corpus carries the 8 creation-plane cases — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/schema-ddl-generation/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(8);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of W71_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen DDL carries the real facts — partition wiring, audit artifact, pii extension, inline FK, defaults", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    const sql = (id: string) => (byId.get(id) as { outcome: { patch: string } })!.outcome.patch;

    expect(sql("create/partition-retention-partman")).toContain(`PARTITION BY RANGE ("created_at")`);
    expect(sql("create/partition-retention-partman")).toContain("partman.create_parent");
    expect(sql("create/partition-retention-partman")).toContain("retention = '90 days'");

    expect(sql("create/audit-trail-artifact")).toContain("_audit");
    expect(sql("create/audit-trail-artifact")).toContain(`PARTITION BY RANGE ("changed_at")`);
    expect(sql("create/audit-trail-artifact")).toContain('"delta" jsonb NOT NULL');

    const pii = sql("create/field-secured-pii-extension");
    expect(pii).toContain("_pii");
    expect(pii).toContain("crypto_keys");
    // the secured column NEVER lives in the base table
    const baseBlock = pii.split("_pii")[0]!;
    expect(baseBlock.includes('"secret_note"')).toBe(false);

    expect(sql("create/foreign-keys-inline")).toContain("FOREIGN KEY");
    expect(sql("create/foreign-keys-inline")).toContain("ON DELETE RESTRICT");

    const defs = sql("create/defaults-family");
    expect(defs).toContain("DEFAULT uuidv7()");
    expect(defs).toContain("clock_timestamp()");
  });

  test("volatile content is normalized — no real-clock bytes in the frozen outcomes", () => {
    const v = vectors();
    for (const c of v.cases) {
      expect(c.outcome.patch).not.toMatch(/generatedAt: 20\d\d-/);
      expect(c.outcome.patch).toContain("generatedAt: NORMALIZED");
    }
  });

  test("ts reference measured green on the full surface — 8/8", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/schema-ddl-generation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 8, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/schema-ddl-generation.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(8);
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "schema-ddl-generation");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(8);
    expect(row.totals).toEqual({ pass: 8, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W71_IDS) expect(names, `${id} must be public`).toContain(`schema-ddl-generation/${id}`);
  });
});
