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
      "happy/csv-en-gb-canonical-utc",
      "happy/csv-en-gb-canonical-europe-rome",
      "happy/csv-en-gb-canonical-america-new-york",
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

  // Canonical csv dialect (export-formatting-engine lane, user-ratified
  // 2026-12-17): UTF-8 BOM at stream start (Excel reads utf-8 correctly),
  // CRLF record terminators (RFC 4180 §2.1), minimal quoting unchanged —
  // the pre-existing LF/no-BOM shape was never a designed contract.
  it("csv downloads expose download headers, BOM, CRLF and exact RFC4180 quoting", () => {
    const csv = goldenCases().find((c) => c.id === "happy/csv-en-gb-quoting");
    const response = csv?.outcome?.responses?.[0];
    expect(response?.status).toBe(200);
    expect(response?.headers?.["content-type"]).toBe("text/csv");
    expect(response?.headers?.["content-disposition"]).toContain("fixture_entity-export-<export-ts-1>.csv");
    expect(response?.body?.startsWith(String.fromCharCode(0xfeff)), "csv body must open with the UTF-8 BOM").toBe(true);
    expect(response?.body).toContain('u-1,A-001,"Alpha, ""quoted""",1234.5,,,,,,,,,\r\n');
    expect(response?.body).toContain('u-2,B-002,"Beta\nline",,,,,,,,,,\r\n');
  });

  // Canonical csv type serialization (same lane, B.2 ratified): csv is a
  // data surface — datetime/date serialize ISO-UTC VERBATIM, the instant is
  // the value. applyTimezone never runs in the csv path: the iana-toggle
  // column valid_at renders in Rome wall in xlsx/html, but in csv it is the
  // unconverted instant. Numbers raw-machine, nulls empty. Process-tz never
  // enters: the three pinned variants must be byte-identical.
  it("csv canonical — datetime serializes ISO-UTC verbatim, never zone-converted", () => {
    const variants = ["utc", "europe-rome", "america-new-york"].map(
      (tz) => `happy/csv-en-gb-canonical-${tz}`,
    );
    const bodies: string[] = [];
    for (const id of variants) {
      const c = goldenCases().find((x) => x.id === id);
      const body = c?.outcome?.responses?.[0]?.body;
      expect(typeof body, `${id} must carry a csv text body`).toBe("string");
      bodies.push(body as string);
    }
    for (const [i, body] of bodies.entries()) {
      const tz = variants[i];
      expect(body.startsWith(String.fromCharCode(0xfeff)), `${tz}: UTF-8 BOM at stream start`).toBe(true);
      expect(body, `${tz}: created_at is the exact ISO-UTC instant, never shifted`).toContain("2026-06-15T10:00:00.000Z");
      expect(body, `${tz}: valid_at is the unconverted instant — the iana toggle never fires in csv`).toContain("2026-06-15T14:30:00.000Z");
      expect(body, `${tz}: second-row created_at ISO-UTC verbatim`).toContain("2026-06-16T22:45:30.000Z");
      expect(body, `${tz}: numbers raw-machine`).toContain("1234.5");
      expect(body, `${tz}: records terminate CRLF`).toContain("\r\n");
      expect(body, `${tz}: no JS-locale garbage may survive`).not.toContain("GMT+");
      expect(body, `${tz}: no JS-locale garbage may survive`).not.toContain("Mon Jun");
    }
    expect(new Set(bodies).size, "the three pinned variants must be byte-identical — process tz is never csv semantics").toBe(1);
  });

  it("html escapes user values and applies the measured it-IT formats", () => {
    const html = goldenCases().find((c) => c.id === "happy/html-it-it-formatting-escaping");
    const body = html?.outcome?.responses?.[0]?.body;
    expect(body).toContain("&lt;b&gt;Alpha&lt;/b&gt; &amp; &quot;quoted&quot;");
    expect(body, "plain number — no-padding quality standard (F5) + grouping-always (GROUP): 4-digit Italian groups like Excel/fiscal, never CLDR-sparse").toContain("<td>1.234,5</td>");
    expect(body).toContain("<td>15/06/2026, 12:00:00</td>");
  });

  it("xlsx downloads carry stable workbook semantics — sheet, rows and table", () => {
    const xlsx = goldenCases().find((c) => c.id === "happy/xlsx-en-gb-table-semantics-utc");
    const response = xlsx?.outcome?.responses?.[0];
    expect(response?.body_kind).toBe("xlsx_semantics");
    const body = response?.body;
    expect(body?.sheet_names).toEqual(["Fixture Entities"]);
    const sheet = body?.worksheets?.[0];
    expect(sheet?.rows?.[0]?.cells?.map((c: any) => c.value)).toEqual(["UUID", "Code", "Display Name", "Amount", "Created At", "Valid At", "Valid Tz", "Enabled", "Price", "Currency", "Score", "Ratio", "Birthday"]);
    expect(sheet?.rows?.[1]?.cells?.[3]).toEqual({ kind: "number", value: 1234.5, number_format: "#,##0.#####" });
    expect(sheet?.rows?.[1]?.cells?.[4]).toEqual({ kind: "date", value: "2026-06-15T12:00:00", number_format: "dd/mm/yyyy hh:mm:ss" });
    expect(sheet?.tables?.[0]?.ref).toBe("A1:M3");
    expect(sheet?.tables?.[0]?.columns).toEqual(["UUID", "Code", "Display Name", "Amount", "Created At", "Valid At", "Valid Tz", "Enabled", "Price", "Currency", "Score", "Ratio", "Birthday"]);
  });

  // ── Fase 2 — meta-driven derivation (export-formatting-engine lane,
  // user-ratified forks 2026-12-17: F1-a html bool canonical, F2-a date-only
  // YYYY-MM-DD, F4 percent in scope). The meta KNOWS — the export never asks
  // the dev: boolean/currency/percentage/precision/dateonly derive from
  // type/uom/pg_type with zero declaration. ──────────────────────────────

  it("csv derivation — canonical forms flow from meta types with zero dev declaration", () => {
    const c = goldenCases().find((x) => x.id === "happy/csv-en-gb-canonical-utc");
    const body = c?.outcome?.responses?.[0]?.body as string;
    // positional exactness: enabled,price,price_currency,score,ratio,birthday
    // are the trailing columns in template order.
    expect(body, "u-1 derivation tail: bool canonical, numbers raw, iana-style currency verbatim, date-only YYYY-MM-DD").toContain(
      ",true,999.99,EUR,0.2,0.123,2026-06-15\r\n",
    );
    expect(body, "u-2 derivation tail: false canonical, per-row USD verbatim, null ratio/birthday empty").toContain(
      ",false,2500,USD,0.875,,\r\n",
    );
    expect(body, "birthday is NEVER instant-ized — a civil date is not midnight-anywhere").not.toContain("2026-06-15T00:00");
  });

  it("xlsx derivation — boolean/currency/percentage/precision/dateonly cells from meta", () => {
    const variants = ["utc", "europe-rome", "america-new-york"].map(
      (tz) => `happy/xlsx-en-gb-table-semantics-${tz}`,
    );
    const birthdays: string[] = [];
    for (const id of variants) {
      const xlsx = goldenCases().find((x) => x.id === id);
      const sheet = xlsx?.outcome?.responses?.[0]?.body?.worksheets?.[0];
      const cells = sheet?.rows?.[1]?.cells;
      expect(cells?.[7], `${id}: enabled is a typed boolean cell`).toEqual({ kind: "boolean", value: true });
      expect(cells?.[8]?.kind, `${id}: price numeric`).toBe("number");
      expect(cells?.[8]?.number_format, `${id}: price carries the currency numFmt derived from uom linkage — zero dev declaration`).toContain("€");
      expect(cells?.[10]?.number_format, `${id}: score percent — up-to-5 no-padding, ratified F5 quality-preserving standard`).toBe("0.#####%");
      expect(cells?.[11]?.number_format, `${id}: ratio — up-to-5 no-padding optional digits, never invented zeros`).toBe("#,##0.#####");
      expect(cells?.[12]?.kind, `${id}: birthday is a date cell, not a string`).toBe("date");
      birthdays.push(String(cells?.[12]?.value));
    }
    expect(
      new Set(birthdays).size,
      "birthday face-value is identical under every process zone — a civil date is never zone-shifted",
    ).toBe(1);
    expect(birthdays[0], "birthday face value is the calendar date verbatim").toBe("2026-06-15T00:00:00");
  });

  it("html derivation — canonical bool, cultured currency/percent/number, unshifted date-only", () => {
    const html = goldenCases().find((c) => c.id === "happy/html-it-it-formatting-escaping");
    const body = html?.outcome?.responses?.[0]?.body;
    expect(body, "boolean renders canonical lowercase — ratified F1-a, never localized").toContain("<td>true</td>");
    expect(body).toContain("<td>false</td>");
    expect(body, "price formats as it-IT currency with the row currency code").toContain("999,99");
    expect(body, "per-row USD formats fiscal-padded AND grouping-always — 4-digit groups in Italian too (ratified GROUP)").toContain("2.500,00");
    expect(body, "score formats as it-IT percent of the canonical fraction — no-padding: quality preserved, noise never").toContain("<td>20%</td>");
    expect(body, "ratio formats precision-3 from pg_type").toContain("0,123");
    expect(body, "birthday renders as locale calendar date, never shifted").toContain("15/06/2026");
  });

  // RED-pinned 2026-12-16 (xlsx-tz lane, user-ratified fix-a): the export
  // pipeline targets Europe/Rome by default (entity-export.ts:161 — query.timezone
  // absent in these cases). An instant MUST surface in Excel as the target-zone
  // wall-clock — identical under EVERY pinned process tz, because the process
  // clock is never product semantics. 2026-06-15T10:00:00Z in June (CEST +2)
  // is 12:00 Rome wall; row 2 same wall hour the next day. Pre-fix the serial
  // carried wall_target − process_offset: correct-by-accident on UTC machines,
  // wrong everywhere else.
  it("xlsx datetime cells carry the target-zone wall-clock — process-tz deterministic across every pinned zone", () => {
    const variants = ["utc", "europe-rome", "america-new-york"].map(
      (tz) => `happy/xlsx-en-gb-table-semantics-${tz}`,
    );
    const rows1: unknown[] = [];
    const rows2: unknown[] = [];
    for (const id of variants) {
      const c = goldenCases().find((x) => x.id === id);
      const rows = c?.outcome?.responses?.[0]?.body?.worksheets?.[0]?.rows;
      rows1.push(rows?.[1]?.cells?.[4]?.value);
      rows2.push(rows?.[2]?.cells?.[4]?.value);
    }
    for (const v of rows1) expect(v, 'row1 created_at must be 12:00 Rome wall under every process tz').toBe("2026-06-15T12:00:00");
    for (const v of rows2) expect(v, 'row2 created_at must be 12:00 Rome wall the next day under every process tz').toBe("2026-06-16T12:00:00");
    expect(new Set(rows1).size, 'the three pinned variants must be byte-identical — process tz is never product semantics').toBe(1);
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
