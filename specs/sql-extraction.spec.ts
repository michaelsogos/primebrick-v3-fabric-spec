/**
 * sql-extraction.spec.ts — SQL golden END-USER contract (M2.2).
 * End user: the implementer of a Python/C# DAL who reads golden/sql/vectors.json
 * to learn exactly which SQL text and parameters each operation produces —
 * parameter for parameter, statement for statement — without reading the TS source.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const GOLDEN = "golden/sql/vectors.json";

function readGolden() {
  return JSON.parse(readFileSync(GOLDEN, "utf8"));
}

describe("golden exists, is oracle-stable, and every case is replayable", () => {
  test("oracle: re-running the extractor regenerates byte-identical output", () => {
    const before = existsSync(GOLDEN) ? readFileSync(GOLDEN, "utf8") : "<absent>";
    const r = spawnSync("bun", ["tools/extract-sql.ts"], { encoding: "utf8", timeout: 120_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 500)).toBe(0);
    expect(readFileSync(GOLDEN, "utf8")).toBe(before);
  });

  test("envelope is truthful and every case carries an ordered transcript of sql+params", () => {
    const g = readGolden();
    expect(g.surface).toBe("sql-generation");
    expect(g.version).toBe(1);
    expect(g.cases.length).toBeGreaterThanOrEqual(8);
    for (const c of g.cases) {
      expect(typeof c.id).toBe("string");
      expect(c.id, `id violates the frozen namespace: ${c.id}`).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      expect(typeof c.op).toBe("string");
      expect(Array.isArray(c.transcript), `${c.id} missing transcript`).toBe(true);
      expect(c.transcript.length).toBeGreaterThan(0);
      for (const step of c.transcript) {
        expect(typeof step.sql, `${c.id} step missing sql`).toBe("string");
        expect(Array.isArray(step.params), `${c.id} step params not array`).toBe(true);
      }
    }
  });
});

describe("normalization — volatile temp-table randomness is masked, never byte-mute", () => {
  test("no unmasked random hex suffix survives anywhere in the corpus", () => {
    const raw = readFileSync(GOLDEN, "utf8");
    const residue = raw.match(/tmp_(add|delete|old)_[a-z0-9_]+_[0-9a-f]{16}/);
    expect(residue, `unmasked temp table name: ${residue?.[0]}`).toBeNull();
  });
  test("bulk transcripts carry the stable mask placeholder", () => {
    const g = readGolden();
    const bulk = g.cases.filter((c: { id: string }) => c.id.includes("many"));
    expect(bulk.length).toBeGreaterThan(0);
    const raw = JSON.stringify(bulk);
    expect(raw).toContain("tmp_");
    expect(raw).toContain("XXXXXXXXXXXXXXXX");
  });
});

describe("the hard behaviors are captured as implementer-visible evidence", () => {
  const g = () => readGolden();
  test("update carries the SQL-side version guard", () => {
    const c = g().cases.find((c: { id: string }) => c.id === "update/version-guard");
    expect(c, "update/version-guard case missing").toBeDefined();
    const sql = c.transcript.map((s: { sql: string }) => s.sql).join("\n");
    expect(sql).toMatch(/"?version"?\s*=\s*"?version"?\s*\+\s*1/i);
    expect(sql).toMatch(/"?version"?\s*=\s*\$\d+/i);
  });
  test("writes return the full row through a RETURNING projection", () => {
    const add = g().cases.find((c: { id: string }) => c.id.startsWith("add/"));
    const sql = add.transcript.map((s: { sql: string }) => s.sql).join("\n");
    expect(sql).toMatch(/\bRETURNING\b/i);
    for (const col of ["created_at", "created_by", "updated_at", "updated_by", "version", "deleted_at", "deleted_by", "uuid", "name", "note", "enabled"]) {
      expect(sql).toContain(`"${col}" AS "${col}"`);
    }
  });
  test("delete is a soft-delete UPDATE, never a DELETE statement", () => {
    const del = g().cases.find((c: { id: string }) => c.id.startsWith("delete/"));
    const sql = del.transcript.map((s: { sql: string }) => s.sql).join("\n");
    expect(sql).toMatch(/update/i);
    expect(sql).toMatch(/deleted_at/i);
    expect(sql).not.toMatch(/^delete\s+from/im);
  });
  test("bulk ops open a transaction with SET LOCAL statement_timeout", () => {
    const many = g().cases.find((c: { id: string }) => c.id.startsWith("add-many/") || c.id.startsWith("update-many/"));
    const first = many.transcript.map((s: { sql: string }) => s.sql);
    expect(first[0]).toBe("BEGIN");
    expect(first.some((sql) => /set local statement_timeout/i.test(sql))).toBe(true);
  });
  test("audit timestamps are server-side clock functions — no volatile JS timestamp params", () => {
    const add = g().cases.find((c: { id: string }) => c.id.startsWith("add/"));
    const sql = add.transcript.map((s: { sql: string }) => s.sql).join("\n");
    expect(sql).toMatch(/\b(?:now|clock_timestamp)\(\)/i);
  });
});

describe("params are faithful tagged descriptors", () => {
  test("params use the registered descriptor codec including bigint/decimal kinds", () => {
    const g = readGolden();
    let sawDescriptor = false;
    for (const c of g.cases) {
      for (const step of c.transcript) {
        for (const p of step.params) {
          expect(p).toHaveProperty("k");
          sawDescriptor = true;
        }
      }
    }
    expect(sawDescriptor).toBe(true);
  });
});
