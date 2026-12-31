/**
 * entity-export-engine-contract — the END-USER specification of the entity
 * export surface. Current truth (P8 document-generation architecture): the
 * synchronous export stream is DEAD by design — every request to the export
 * path receives the uniform 405 export-channel-migrated problem+json; the
 * export is generated asynchronously via POST and delivered into the user's
 * Downloads drive with a mail notification. The rendering pins this spec
 * once carried (csv quoting, xlsx workbook semantics, culture formatting,
 * pattern/numeric grammars) measured endpoint behavior that no longer
 * exists — they were removed in the 2026-12-31 absorption, and return when
 * the async path lands and this surface re-evolves with it.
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

  // -------------------------------------------------------------------------
  // THE DEATH CONTRACT (P8 document-generation architecture — absorbed in
  // wave py-full-gate-coverage 2026-12-31): the synchronous export stream is
  // dead by design. Every request to the export path — any format, any
  // culture, any pattern, valid or malformed — receives the uniform 405
  // migration response; the export is generated asynchronously and delivered
  // into the user's Downloads drive with a mail notification. The rendering
  // pins this spec once carried (csv quoting, xlsx semantics, culture
  // formatting, pattern/numeric grammars) measured behavior the endpoint no
  // longer reaches: when the async path lands, this surface re-evolves with
  // it. Until then the end-user truth is the migration response, exact.
  // -------------------------------------------------------------------------

  it("every request family receives the uniform 405 migration response — happy, denial, pattern, numeric alike", () => {
    const deaths = goldenCases().filter((c) => c.id !== "shape/route-absent-without-permission");
    expect(deaths.length, "the census covers every family except the permission-shape case").toBe(goldenCases().length - 1);
    for (const c of deaths) {
      const response = c.outcome?.responses?.[0];
      expect(response?.status, `${c.id}: sync export is dead — 405, never the old stream`).toBe(405);
      expect(response?.headers?.["content-type"], `${c.id}: the death answer is json`).toBe("application/json");
    }
  });

  it("the migration problem+json is exact — type, title, status, internal_code and the async guidance", () => {
    for (const c of goldenCases().filter((x) => x.id !== "shape/route-absent-without-permission")) {
      const body = c.outcome?.responses?.[0]?.body;
      expect(body?.type, `${c.id}: type`).toBe("https://primebrick.io/errors/export-channel-migrated");
      expect(body?.title, `${c.id}: the human title`).toBe("Export channel migrated");
      expect(body?.status, `${c.id}: body status mirrors the wire`).toBe(405);
      expect(body?.internal_code, `${c.id}: internal_code`).toBe("EXPORT_CHANNEL_MIGRATED");
      expect(body?.detail, `${c.id}: the detail guides to the async POST path`).toContain("POST this same path");
      expect(body?.detail, `${c.id}: the detail names the delivery — Downloads drive with mail notification`).toContain("Downloads");
    }
  });

  it("the migration response precedes validation entirely — a malformed file_type learns about the migration, never the old 400", () => {
    const bad = goldenCases().find((c) => c.id === "denial/file-type-invalid");
    const response = bad?.outcome?.responses?.[0];
    expect(response?.status, "even malformed requests meet the death first — validation is unreachable").toBe(405);
    expect(response?.body?.internal_code).toBe("EXPORT_CHANNEL_MIGRATED");
  });

  it("without permission the route stays absent — 404 ROUTE_NOT_FOUND, the death changes nothing about visibility", () => {
    const shape = goldenCases().find((c) => c.id === "shape/route-absent-without-permission");
    const response = shape?.outcome?.responses?.[0];
    expect(response?.status).toBe(404);
    expect(response?.body?.internal_code).toBe("ROUTE_NOT_FOUND");
  });

  // Oracle semantics derive from registry/expectations.json — green = the
  // tribunal absolves every case; designed-red = a ratified pending wave:
  // measured, census-complete, and still condemning — going all-green fails
  // this oracle until the expectation flips.
  const pyVerdict: string = (JSON.parse(readFileSync("registry/expectations.json", "utf8")) as {
    languages: { py: { surfaces: Record<string, { verdict: string }> } };
  }).languages.py.surfaces["entity-export-engine"].verdict;

  it("the python implementation is measured per declared expectation", () => {
    const totals = reportTotals(REPORT_PY);
    expect(totals, "the python measurement evidence exists").not.toBeNull();
    if (pyVerdict === "designed-red") {
      expect(totals!.pass + totals!.fail, "the measurement covers the full canonical census").toBe(goldenCases().length);
      expect(
        totals!.fail,
        "designed-red must still condemn (fail >= 1) — if the conformance wave landed, flip registry/expectations.json",
      ).toBeGreaterThanOrEqual(1);
    } else {
      expect(totals!.fail).toBe(0);
      expect(totals!.pass).toBe(goldenCases().length);
    }
  });

  it("the compliance matrix carries entity-export-engine per declared expectation", () => {
    expect(existsSync(MATRIX)).toBe(true);
    const matrix = readFileSync(MATRIX, "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| entity-export-engine"));
    expect(row, "matrix row for entity-export-engine missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2], "ts cell green — the reference is always conformant").toBe("+");
    expect(cells[3], "py cell coheres with the declared expectation").toBe(pyVerdict === "designed-red" ? "-" : "+");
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
