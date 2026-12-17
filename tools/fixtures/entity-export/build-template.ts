/**
 * build-template — regenerates `template.xlsx`, the export-engine fixture
 * template. The file is a fixture INPUT (hand-authored surface, not
 * extraction output), but regenerating it by hand-editing a binary xlsx is
 * error-prone; this script is the reproducible source of its layout.
 *
 * Layout contract:
 *   row 1 — header translation tags `{?col_<field>}`
 *   row 2 — data loop tags `{#<field>}`
 * Columns mirror fixtureExportMeta() order — including the iana-toggle pair
 * valid_at/valid_tz: the toggle must be exerciseable end-to-end (wall-clock
 * conversion in xlsx/html, canonical instant passthrough in csv).
 *
 * Run: `bun tools/fixtures/entity-export/build-template.ts`
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "../../../../primebrick-v3-sdk/node_modules/exceljs/excel.js";

const FIELDS = [
  "uuid",
  "code",
  "display_name",
  "amount",
  "created_at",
  "valid_at",
  "valid_tz",
  "enabled",
  "price",
  "price_currency",
  "score",
  "ratio",
  "birthday",
];

async function main(): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Export");

  sheet.getRow(1).values = FIELDS.map((f) => `{?col_${f}}`);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(2).values = FIELDS.map((f) => `{#${f}}`);
  sheet.getRow(1).commit?.();
  sheet.getRow(2).commit?.();

  // The export engine detects the template's own Excel table and re-projects
  // it over the generated data range — the table IS part of the fixture
  // surface (original fixture: ExportTable / TableStyleMedium9, row stripes).
  sheet.addTable({
    name: "ExportTable",
    displayName: "ExportTable",
    ref: `A1:${String.fromCharCode(64 + FIELDS.length)}2`,
    headerRow: true,
    totalsRowShown: false,
    style: {
      theme: "TableStyleMedium9",
      showFirstColumn: false,
      showLastColumn: false,
      showRowStripes: true,
      showColumnStripes: false,
    },
    columns: FIELDS.map((f) => ({ name: `{?col_${f}}` })),
    // exceljs requires explicit row definitions AND writes them into the
    // sheet — they must carry the real tag values or the scan surface is
    // destroyed. One data row, matching the original fixture shape (ref
    // header + single tag row).
    rows: [FIELDS.map((f) => `{#${f}}`)],
  });

  const out = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "template.xlsx",
  );
  await workbook.xlsx.writeFile(out);
  console.log(`template.xlsx regenerated — ${FIELDS.length} columns`);
}

void main();
