/**
 * entity-export-engine-contract — the END-USER specification of the entity
 * export surface (W16c). What a real HTTP client observes when downloading
 * csv/html/xlsx through the entity router: exact file_type validation,
 * permission-derived registration, download headers, csv quoting, html
 * locale formatting/escaping and stable xlsx workbook semantics.
 *
 * This spec is the contract — the implementation is the proof. RED until
 * the golden exists, the reference oracle passes and the python port is
 * measured; never weaken an assertion to make it pass.
 */
import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/entity-export-engine/vectors.json";
const REPORT_TS = "harness/out/compliance/entity-export-engine.json";
const REPORT_PY = "harness/out/compliance/entity-export-engine.py.json";
const MATRIX = "compliance/matrix.md";

function goldenCases(): { id: string; outcome?: any }[] {
  if (!existsSync(GOLDEN)) return [];
  return (JSON.parse(readFileSync(GOLDEN, "utf8")).cases ?? []) as { id: string; outcome?: any }[];
}

function reportTotals(path: string): { pass: number; fail: number } | null {
  if (!existsSync(path)) return null;
  const report = JSON.parse(readFileSync(path, "utf8"));
  const cases = report.cases ?? [];
  const pass = cases.filter((c: { verdict?: string }) => c.verdict === "pass").length;
  return { pass, fail: cases.length - pass };
}

describe("entity-export-engine contract — end-user behavior", () => {
  it("the golden contract exists and carries the export-engine cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = goldenCases().map((c) => c.id);
    for (const required of [
      "denial/file-type-invalid",
      "shape/route-absent-without-permission",
      "happy/csv-en-gb-quoting",
      "happy/html-it-it-formatting-escaping",
      "happy/xlsx-en-gb-table-semantics-utc",
      "happy/xlsx-en-gb-table-semantics-europe-rome",
      "happy/xlsx-en-gb-table-semantics-america-new-york",
    ]) {
      expect(ids).toContain(required);
    }
  });

  it("the reference (TypeScript) oracle passes every case end-to-end", () => {
    const totals = reportTotals(REPORT_TS);
    expect(totals).not.toBeNull();
    expect(totals!.fail).toBe(0);
    expect(totals!.pass).toBe(goldenCases().length);
  });

  it("invalid file_type carries the exact end-user 400 detail", () => {
    const bad = goldenCases().find((c) => c.id === "denial/file-type-invalid");
    const response = bad?.outcome?.responses?.[0];
    expect(response?.status).toBe(400);
    expect(response?.body?.detail).toBe("Query param 'file_type' must be csv|xlsx|html");
  });

  it("csv downloads expose download headers and exact RFC4180-like quoting", () => {
    const csv = goldenCases().find((c) => c.id === "happy/csv-en-gb-quoting");
    const response = csv?.outcome?.responses?.[0];
    expect(response?.status).toBe(200);
    expect(response?.headers?.["content-type"]).toBe("text/csv");
    expect(response?.headers?.["content-disposition"]).toContain("fixture_entity-export-<export-ts-1>.csv");
    expect(response?.body).toContain('u-1,A-001,"Alpha, ""quoted""",1234.5,\n');
    expect(response?.body).toContain('u-2,B-002,"Beta\nline",,\n');
  });

  it("html escapes user values and applies the measured it-IT formats", () => {
    const html = goldenCases().find((c) => c.id === "happy/html-it-it-formatting-escaping");
    const body = html?.outcome?.responses?.[0]?.body;
    expect(body).toContain("&lt;b&gt;Alpha&lt;/b&gt; &amp; &quot;quoted&quot;");
    expect(body).toContain("<td>1234,50</td>");
    expect(body).toContain("<td>15/06/2026, 12:00:00</td>");
  });

  it("xlsx downloads carry stable workbook semantics — sheet, rows and table", () => {
    const xlsx = goldenCases().find((c) => c.id === "happy/xlsx-en-gb-table-semantics-utc");
    const response = xlsx?.outcome?.responses?.[0];
    expect(response?.body_kind).toBe("xlsx_semantics");
    const body = response?.body;
    expect(body?.sheet_names).toEqual(["Fixture Entities"]);
    const sheet = body?.worksheets?.[0];
    expect(sheet?.rows?.[0]?.cells?.map((c: any) => c.value)).toEqual(["UUID", "Code", "Display Name", "Amount", "Created At"]);
    expect(sheet?.rows?.[1]?.cells?.[3]).toEqual({ kind: "number", value: 1234.5 });
    expect(sheet?.rows?.[1]?.cells?.[4]).toEqual({ kind: "date", value: "2026-06-15T12:00:00", number_format: "mm-dd-yy" });
    expect(sheet?.tables?.[0]?.ref).toBe("A1:E3");
    expect(sheet?.tables?.[0]?.columns).toEqual(["UUID", "Code", "Display Name", "Amount", "Created At"]);
  });

  it("the python implementation is measured against the same golden", () => {
    const totals = reportTotals(REPORT_PY);
    expect(totals).not.toBeNull();
    expect(totals!.fail).toBe(0);
    expect(totals!.pass).toBe(goldenCases().length);
  });

  it("the compliance matrix carries entity-export-engine green in both languages", () => {
    expect(existsSync(MATRIX)).toBe(true);
    const matrix = readFileSync(MATRIX, "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| entity-export-engine"));
    expect(row, "matrix row for entity-export-engine missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
