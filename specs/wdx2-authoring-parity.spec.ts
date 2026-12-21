/**
 * wdx2-authoring-parity.spec.ts — END-USER contract of the authoring-parity
 * surface (the permanent condemnation the user ratified on 2026-12-21).
 *
 * The end user is the brick author: they declare an entity ONCE in their
 * language's native decorated-class form — TS decorators+mixins, python
 * @entity/column()/key()+mixins — and the SAME logical entity must produce
 * the SAME meta facts on both sides. This surface measures that parity on
 * every tribunal run: a drift in either authoring chain is condemned
 * permanently, never discovered by accident again.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 3 census entities — full capability
 *     (auditable+deletable), audit-only, plain — extraction-generated;
 *  2. the frozen projections carry the canonical facts: assembly order
 *     audit→deletable→key→domain, semantic pins (version int4, actor refs),
 *     inference facts, nullable semantics;
 *  3. the ts reference measured green on all 3;
 *  4. python measured green on the same census — the authoring layer IS
 *     the parity, this is the permanent condemnation;
 *  5. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/entity-authoring-parity/vectors.json", "utf8"));
const SURFACE_IDS = ["entity/customer-full", "entity/apikey-audit-only", "entity/telemetry-plain"];

interface Projection {
  entity_class: string;
  table: string;
  schema: string;
  columns: {
    name: string;
    pg_type: string;
    nullable: boolean;
    key: boolean;
    unique: boolean;
    audit: string | null;
    deletable: string | null;
    ref: string | null;
    default_sql: string | null;
    length: number | null;
  }[];
}

describe("W-DX.2 — entity-authoring-parity is a permanent censused surface", () => {
  test("the golden corpus carries the 3 census entities — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/entity-authoring-parity/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(3);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of SURFACE_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen projections carry the canonical authoring facts", () => {
    const v = vectors();
    const byId = new Map<string, Projection>(v.cases.map((c: { id: string; outcome: Projection }) => [c.id, c.outcome]));
    const full = byId.get("entity/customer-full")!;
    expect(full.table).toBe("customer");
    expect(full.schema).toBe("crm");

    // canonical assembly order — audit group → deletable group → key → domain
    const names = full.columns.map((c) => c.name);
    expect(names.slice(0, 7)).toEqual([
      "created_at", "created_by", "updated_at", "updated_by", "version",
      "deleted_at", "deleted_by",
    ]);
    expect(names[7]).toBe("uuid");

    // semantic pins — version is int4 storage, actor columns carry the ref
    const byName = new Map(full.columns.map((c) => [c.name, c]));
    expect(byName.get("version")!.pg_type).toBe("int4");
    expect(byName.get("created_by")!.ref).toBe("user_profile");
    expect(byName.get("updated_by")!.ref).toBe("user_profile");
    expect(byName.get("created_at")!.default_sql).toBe("clock_timestamp()");
    expect(byName.get("version")!.default_sql).toBe("1");

    // inference facts — varchar(N) folded, nullable semantics verbatim
    expect(byName.get("vat_number")!.pg_type).toBe("varchar(100)");
    expect(byName.get("vat_number")!.unique).toBe(true);
    expect(byName.get("vat_number")!.nullable).toBe(false);
    expect(byName.get("notes")!.nullable).toBe(true);
    expect(byName.get("notes")!.pg_type).toBe("text");

    // uuid key carries the explicit uuid storage — never the surrogate int8
    expect(byName.get("uuid")!.pg_type).toBe("uuid");
    expect(byName.get("uuid")!.key).toBe(true);

    // audit-only entity: no deletable columns at all
    const auditOnly = byId.get("entity/apikey-audit-only")!;
    expect(auditOnly.columns.some((c) => c.deletable !== null)).toBe(false);
    expect(auditOnly.columns.some((c) => c.audit !== null)).toBe(true);

    // plain entity: no audit, no deletable — capability-free composition
    const plain = byId.get("entity/telemetry-plain")!;
    expect(plain.columns.every((c) => c.audit === null && c.deletable === null)).toBe(true);
  });

  test("ts reference measured green on the full surface — 3/3", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-authoring-parity.json", "utf8"));
    expect(report.totals).toEqual({ pass: 3, fail: 0 });
  });

  test("python measured green on the same census — the authoring layer IS the parity", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-authoring-parity.py.json", "utf8"));
    expect(report.totals).toEqual({ pass: 3, fail: 0 });
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-authoring-parity");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(3);
    expect(row.totals).toEqual({ pass: 3, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of SURFACE_IDS) expect(names, `${id} must be public`).toContain(`entity-authoring-parity/${id}`);
  });
});
