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

  // ── Fase 3a — dev pattern overrides (F6/F7 ratificati 2026-12-18) ────────
  // The end-user truths: the dev declares per-column patterns; conversion
  // happens ONLY where declared (never ambient); xlsx keeps typed cells with
  // culture-pinned numFmt; csv/html render byte-exact in request culture.

  it("csv pattern — zone conversion happens ONLY where the dev declares it", () => {
    const variants = ["utc", "europe-rome", "america-new-york"].map(
      (tz) => `happy/csv-en-gb-pattern-zone-grammar-${tz}`,
    );
    const bodies: string[] = [];
    for (const id of variants) {
      const c = goldenCases().find((x) => x.id === id);
      bodies.push(c?.outcome?.responses?.[0]?.body as string);
    }
    for (const [i, body] of bodies.entries()) {
      // THE per-row proof: u-1 and u-2 carry the SAME valid_at instant
      // (2026-06-15T14:30:00Z) — Rome row renders 16:30, New York row 10:30.
      // The conversion is driven purely by each row's own declared data.
      expect(body, `variant ${i}: u-1 valid_at renders the Rome wall via declared {iana}`).toContain(
        ",15/06/2026 16:30,Europe/Rome,",
      );
      expect(body, `variant ${i}: u-2 SAME INSTANT renders the New York wall — per-row conversion made visible`).toContain(
        ",15/06/2026 10:30,America/New_York,",
      );
      // Naked pattern = UTC components always (F6): 10:00Z stays 10:00 —
      // nobody has the right to shift the value without a declaration.
      expect(body, `variant ${i}: created_at naked pattern renders UTC components verbatim`).toContain(
        ",2026-06-15 10:00,",
      );
      // birthday is September 15 — the en-GB short month is `Sept` (4 letters,
      // byte-probed Intl fact), never `Sep`.
      expect(body, `variant ${i}: birthday textual month renders the en-GB Sept trap correctly`).toContain(
        "15 Sept 2026",
      );
    }
    expect(
      new Set(bodies).size,
      "pattern rendering is byte-identical under every process zone — conversion is declared, never ambient",
    ).toBe(1);
  });

  it("csv pattern offset — fixed-offset conversion declared in the pattern", () => {
    const c = goldenCases().find((x) => x.id === "happy/csv-en-gb-pattern-offset");
    const body = c?.outcome?.responses?.[0]?.body as string;
    // 2026-06-15T10:00:00Z + 02:00 declared offset = 12:00 wall.
    expect(body, "created_at with {+02:00} renders 12:00 — the declared conversion, byte-exact").toContain(
      ",15/06/2026 12:00,",
    );
  });

  it("xlsx pattern — typed cells preserved, numFmt converted with culture pinning", () => {
    const variants = ["utc", "europe-rome", "america-new-york"].map(
      (tz) => `happy/xlsx-it-it-pattern-numfmt-culture-${tz}`,
    );
    const facesValidAt: string[] = [];
    for (const id of variants) {
      const xlsx = goldenCases().find((x) => x.id === id);
      const sheet = xlsx?.outcome?.responses?.[0]?.body?.worksheets?.[0];
      const cells1 = sheet?.rows?.[1]?.cells;
      const cells2 = sheet?.rows?.[2]?.cells;
      // typed cells survive the override — the file stays a live data surface.
      expect(cells1?.[5]?.kind, `${id}: valid_at stays a typed date cell under the dev pattern`).toBe("date");
      expect(cells1?.[4]?.number_format, `${id}: created_at numFmt converted LDML→Excel`).toBe("yyyy-mm-dd hh:mm");
      expect(cells1?.[5]?.number_format, `${id}: valid_at numFmt — no culture pin: no textual tokens`).toBe("dd/mm/yyyy hh:mm");
      expect(
        cells1?.[12]?.number_format,
        `${id}: birthday numFmt carries the request-culture pin — F7: textual month renders Italian for EVERY reader`,
      ).toBe("[$-it-IT]dd mmm yyyy");
      facesValidAt.push(String(cells1?.[5]?.value), String(cells2?.[5]?.value));
    }
    // the per-row wall-clock baked into the serial — same instant, two walls.
    expect(facesValidAt[0], "u-1 valid_at baked as the Rome wall").toBe("2026-06-15T16:30:00");
    expect(facesValidAt[1], "u-2 valid_at SAME INSTANT baked as the New York wall").toBe("2026-06-15T10:30:00");
  });

  it("html pattern — byte-exact rendering in the request culture", () => {
    const c = goldenCases().find((x) => x.id === "happy/html-it-it-pattern-culture");
    const body = c?.outcome?.responses?.[0]?.body;
    expect(body, "u-1 valid_at renders the Rome wall").toContain("<td>15/06/2026 16:30</td>");
    expect(body, "u-2 SAME INSTANT renders the New York wall").toContain("<td>15/06/2026 10:30</td>");
    expect(body, "birthday textual month renders Italian — giu-style short names").toContain("15 set 2026");
    expect(body, "created_at naked UTC").toContain("<td>2026-06-15 10:00</td>");
  });

  it("pattern misuse is a loud construction error, never a silent degradation", () => {
    const noSibling = goldenCases().find((x) => x.id === "denial/pattern-iana-without-sibling");
    const timeOnDate = goldenCases().find((x) => x.id === "denial/pattern-time-token-on-dateonly");
    const s1 = noSibling?.outcome?.responses?.[0]?.status;
    const s2 = timeOnDate?.outcome?.responses?.[0]?.status;
    expect(s1, "{iana} without a meta-derived timezoneField must REFUSE the export").not.toBe(200);
    expect(s2, "time tokens on a civil-date column must REFUSE the export — never a fake midnight").not.toBe(200);
    const body1 = JSON.stringify(noSibling?.outcome?.responses?.[0]?.body ?? "");
    const body2 = JSON.stringify(timeOnDate?.outcome?.responses?.[0]?.body ?? "");
    expect(body1, "the refusal names the problem — the dev reads what to fix").toMatch(/iana/i);
    expect(body2, "the refusal names the dateonly violation").toMatch(/dateonly|date-only|civil/i);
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

// ---------------------------------------------------------------------------
// Fase SPEC-CHAPTER — the language-neutral prose specification chapter.
// The end-user here is the IMPLEMENTER IN ANOTHER LANGUAGE (C#, Rust, …):
// the chapter is what lets them implement without reading the TypeScript
// reference. Every normative claim is enforcement-backed by golden evidence —
// a claim without measurement is a lie waiting to happen.
// ---------------------------------------------------------------------------

describe("the language-neutral chapter — implementer-facing contract", () => {
  const CHAPTER = "spec/entity-export.md";
  const chapterText = (): string => {
    try {
      return require("node:fs").readFileSync(CHAPTER, "utf8");
    } catch {
      return "";
    }
  };

  it("the chapter exists, is versioned, and declares RFC2119 keyword semantics", () => {
    const text = chapterText();
    expect(text.length, `${CHAPTER} missing — the implementer has no language-neutral contract`).toBeGreaterThan(0);
    expect(text, "the chapter carries a Specification version header").toMatch(/Specification version:\s*\d+\.\d+\.\d+/);
    expect(text, "RFC2119 keyword interpretation is declared").toMatch(/RFC2119/);
  });

  it("the manifest wires the chapter and the versions cohere", () => {
    const manifest = JSON.parse(require("node:fs").readFileSync("spec/manifest.json", "utf8"));
    const surface = manifest.surfaces.find((s: { surface: string }) => s.surface === "entity-export-engine");
    expect(surface.spec_chapter, "manifest spec_chapter must point at the chapter").toBe(CHAPTER);
    const m = chapterText().match(/Specification version:\s*(\d+\.\d+\.\d+)/);
    expect(m, "chapter version header present").not.toBeNull();
    expect(surface.spec_version, "manifest spec_version coheres with the chapter header").toBe(m?.[1]);
  });

  it("mandatory sections — everything an implementer needs without reading the reference", () => {
    const text = chapterText();
    for (const section of [
      "Scope",
      "Terminology",
      "Canonical csv",
      "Meta-Derived",
      "Pattern Override",
      "Zone Grammar",
      "Error Contract",
      "Conformance",
      "Non-Goals",
    ]) {
      expect(text, `chapter section missing: ${section}`).toMatch(new RegExp(`##\\s*\\d*\\.?\\s*${section}`, "i"));
    }
  });

  it("anti-drift — every happy/denial id cited in the chapter exists in the golden", () => {
    const text = chapterText();
    const golden = JSON.parse(require("node:fs").readFileSync("golden/entity-export-engine/vectors.json", "utf8"));
    const realIds = new Set(golden.cases.map((x: { id: string }) => x.id));
    const cited = [...text.matchAll(/`((?:happy|denial)\/[a-z0-9-]+)`/g)].map((m) => m[1]);
    expect(cited.length, "the chapter cites golden evidence — claims without measurement are lies").toBeGreaterThanOrEqual(8);
    for (const id of cited) expect(realIds.has(id), `cited id missing from golden: ${id}`).toBe(true);
  });

  it("grammar coverage — the golden measures the full implemented grammar, not a subset", () => {
    const ids = goldenCases().map((x) => x.id);
    // token forms: year2, long-month MMMM, quoted literals, escape, negative
    // offset — implemented in both languages, unmeasured before this chapter.
    expect(ids, "year2/quoted-literal/long-month/negative-offset token forms measured").toContain("happy/csv-en-gb-pattern-token-forms-utc");
    for (const denial of [
      "denial/pattern-invalid-iana",
      "denial/pattern-on-string-column",
      "denial/pattern-no-tokens",
      "denial/pattern-zone-on-dateonly",
    ]) {
      expect(ids, `denial family measured: ${denial}`).toContain(denial);
    }
  });
});


// ---------------------------------------------------------------------------
// Fase 3b — numeric pattern override (B.8 + F8 ratificati 2026-12-18).
// The end-user truths, byte-exact: naked patterns render CULTURE-INVARIANT
// in csv (the DATA-ETL surface) regardless of request culture; html follows
// the request culture because the surface IS culture; `:{raw}` and
// `:{<bcp47>}` are the dev's explicit pins across every surface. Rounding is
// half-up in the decimal domain, owned by the interpreter, never library luck.
// ---------------------------------------------------------------------------

describe("numeric pattern override — end-user behavior (Fase 3b)", () => {
  const caseBody = (id: string): any =>
    goldenCases().find((x) => x.id === id)?.outcome?.responses?.[0];

  it("csv naked patterns render culture-invariant — even under an it-IT request", () => {
    // THE F8 ratification proof: the probe carries locale=it-IT on purpose.
    // The bytes must be the invariant en-shape — invariant is the "UTC of
    // numbers": deterministic, never ambient, suitable for DATA-ETL surfaces.
    const res = caseBody("happy/csv-pattern-numeric-invariant");
    expect(res?.status, "the export succeeds").toBe(200);
    const body = res?.body as string;
    // amount `#,##0.00`: grouping comma inside the value — RFC4180 quoting
    // carries it, invariant separators (comma grouping, dot decimal).
    expect(body, "u-1 amount invariant grouped — quoted because the grouping comma is inside").toContain(
      ',"1,234.50",',
    );
    expect(body, "u-2 amount invariant grouped").toContain(',"2,500.75",');
    // ratio `#0.00`: the bank-file shape — no grouping, no quoting; 0.125
    // measures round-half-up in the decimal domain (exact in binary FP).
    expect(body, "u-1 ratio rounds half-up to 0.13 — never library-luck rounding").toContain(",0.13,");
    expect(body, "u-2 ratio padded to the declared width").toContain(",0.50,");
    // score `0%`: ICU percent multiplies by 100 — 0.2 renders 20%; and the
    // decimal-domain rounding proof: 0.075 x100 = 7.5, half-up renders 8%
    // (binary FP would say 7 — the interpreter rounds decimal digits).
    expect(body, "u-1 score 0.2 renders 20% — the x100 ICU truth").toContain(",20%,");
    expect(body, "u-2 score 0.075 renders 8% — decimal-domain half-up of exactly 7.5").toContain(",8%,");
    // and the decisive negative: NO Italian-shaped number anywhere — the
    // request culture must not leak into the csv surface.
    expect(body, "no comma-decimal Italian shape leaks into csv — invariant is absolute").not.toContain("1.234,50");
  });

  it("csv declared culture — :{it-IT} forces Italian bytes in an en-GB request, per-column only", () => {
    // The commercialista proof: the dev pins the culture explicitly; the
    // naked sibling column renders invariant alongside — the declaration
    // owns exactly its own column, never the row.
    const res = caseBody("happy/csv-pattern-numeric-declared-culture");
    expect(res?.status).toBe(200);
    const body = res?.body as string;
    expect(body, "u-1 amount declared-Italian — comma decimal, dot grouping").toContain(',"1.234,50",');
    expect(body, "u-2 amount declared-Italian").toContain(',"2.500,75",');
    expect(body, "u-1 ratio naked stays invariant in the same row — per-column resolution").toContain(",0.13,");
  });

  it("html naked patterns follow the request culture — :{raw} overrides even the human surface", () => {
    const res = caseBody("happy/html-pattern-numeric-culture");
    expect(res?.status).toBe(200);
    const body = res?.body as string;
    // amount `#,##0.00` naked in an it-IT html: the request culture shapes it.
    expect(body, "u-1 amount renders Italian — the human surface IS culture").toContain("<td>1.234,50</td>");
    expect(body, "u-2 amount renders Italian").toContain("<td>2.500,75</td>");
    // price `#,##0.00:{raw}`: invariant even here — and the currency-meta
    // column renders as a plain number because the dev's pattern carries no
    // currency token: the dev owns the structure, always.
    expect(body, "u-1 price raw — invariant inside the Italian document").toContain("<td>999.99</td>");
    expect(body, "u-2 price raw — invariant grouping proof: 2,500.00").toContain("<td>2,500.00</td>");
  });

  it("xlsx numeric patterns — typed cells, mechanical numFmt, per-row invariant currency literals", () => {
    const res = caseBody("happy/xlsx-pattern-numeric-numfmt");
    expect(res?.status).toBe(200);
    const sheet = res?.body?.worksheets?.[0];
    const cells1 = sheet?.rows?.[1]?.cells;
    const cells2 = sheet?.rows?.[2]?.cells;
    // amount index 3 — typed number, mechanical numFmt conversion.
    expect(cells1?.[3]?.kind, "amount stays a typed numeric cell — the data surface never dies").toBe("number");
    expect(cells1?.[3]?.value, "the raw value is preserved — formatting is display-only").toBe(1234.5);
    expect(cells1?.[3]?.number_format, "numFmt is the pattern byte-exactly — conversion is mechanical").toBe("#,##0.00");
    // score index 10 — percent numFmt native.
    expect(cells1?.[10]?.number_format, "percent pattern converts to native numFmt").toBe("0%");
    // price index 8 — `¤` resolves per-row; naked in xlsx resolves INVARIANT
    // (data surface) = ISO code literals: EUR on u-1, USD on u-2.
    expect(cells1?.[8]?.number_format, "u-1 EUR row — invariant ISO literal").toBe('#,##0.00 "EUR"');
    expect(cells2?.[8]?.number_format, "u-2 USD row — same column, per-row resolution").toBe('#,##0.00 "USD"');
    expect(cells1?.[8]?.kind, "price stays a typed numeric cell").toBe("number");
  });

  it("numeric misuse is a loud construction error naming the violation", () => {
    for (const [id, rx, why] of [
      ["denial/numeric-pattern-scientific", /scientific|excluded|E\b/i, "scientific notation is outside the closed subset"],
      ["denial/numeric-pattern-currency-on-plain", /currency/i, "currency token without currency meta — no per-row data exists"],
      ["denial/numeric-pattern-culture-not-measured", /culture|measured|de-DE/i, "unmeasured culture — the honest extensibility contract"],
      ["denial/numeric-pattern-on-datetime-column", /numeric|datetime|type/i, "numeric grammar on a datetime column — disjoint families"],
    ] as const) {
      const res = caseBody(id);
      expect(res?.status, `${id}: the export must be refused — never silent degradation`).not.toBe(200);
      const body = JSON.stringify(res?.body ?? "");
      expect(body, `${id}: the refusal names what the dev must fix — ${why}`).toMatch(rx);
    }
  });
});
