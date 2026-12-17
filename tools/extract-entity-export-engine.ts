/**
 * extract-entity-export-engine — regenerate golden/entity-export-engine/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { executeExportScenario, maskExportVolatileDeep } from "./entity-export-fixture.ts";

const BASE = "/api/v1/entities/fixture_entity";

const EN_DICT = {
  "fixture.uuid": "UUID",
  "fixture.code": "Code",
  "fixture.display_name": "Display Name",
  "fixture.amount": "Amount",
  "fixture.created_at": "Created At",
  "fixture.valid_at": "Valid At",
  "fixture.valid_tz": "Valid Tz",
  "fixture.enabled": "Enabled",
  "fixture.price": "Price",
  "fixture.price_currency": "Currency",
  "fixture.score": "Score",
  "fixture.ratio": "Ratio",
  "fixture.birthday": "Birthday",
  "fixture_module.entities.fixture_entity.singular": "Fixture Entity",
  "fixture_module.entities.fixture_entity.plural": "Fixture Entities",
};

const IT_DICT = {
  "fixture.uuid": "UUID",
  "fixture.code": "Codice",
  "fixture.display_name": "Nome visualizzato",
  "fixture.amount": "Importo",
  "fixture.created_at": "Creato il",
  "fixture.valid_at": "Valido dal",
  "fixture.valid_tz": "Fuso validità",
  "fixture.enabled": "Attivo",
  "fixture.price": "Prezzo",
  "fixture.price_currency": "Valuta",
  "fixture.score": "Punteggio",
  "fixture.ratio": "Rapporto",
  "fixture.birthday": "Compleanno",
  "fixture_module.entities.fixture_entity.singular": "Entità fixture",
  "fixture_module.entities.fixture_entity.plural": "Entità fixture",
};

const CASES = [
  {
    id: "denial/file-type-invalid",
    input: {
      op_kind: "entity_scenario",
      rows: [],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=pdf` }],
    },
  },
  {
    id: "shape/route-absent-without-permission",
    input: {
      op_kind: "entity_scenario",
      permissions: { export: false, get: false, update: false, delete: false },
      rows: [],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/csv-en-gb-quoting",
    input: {
      op_kind: "entity_scenario",
      rows: [
        { uuid: "u-1", code: "A-001", display_name: "Alpha, \"quoted\"", amount: 1234.5 },
        { uuid: "u-2", code: "B-002", display_name: "Beta\nline", amount: null },
      ],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/html-it-it-formatting-escaping",
    input: {
      op_kind: "entity_scenario",
      rows: [
        {
          uuid: "u-1",
          code: "A-001",
          display_name: "<b>Alpha</b> & \"quoted\"",
          amount: 1234.5,
          created_at: "2026-06-15T10:00:00Z",
          valid_at: "2026-06-15T14:30:00Z",
          valid_tz: "Europe/Rome",
          enabled: true,
          price: 999.99,
          price_currency: "EUR",
          score: 0.2,
          ratio: 0.123,
          birthday: "2026-06-15",
        },
        {
          uuid: "u-2",
          code: "B-002",
          display_name: "Beta\nline",
          amount: null,
          created_at: "2026-06-16T10:00:00Z",
          valid_at: null,
          valid_tz: "America/New_York",
          enabled: false,
          price: 2500,
          price_currency: "USD",
          score: 0.875,
          ratio: null,
          birthday: null,
        },
      ],
      export: { dict: IT_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=html&locale=it-IT` }],
    },
  },
  {
    id: "happy/xlsx-en-gb-table-semantics",
    // Multi-TZ measurement (user-ratified 2026-12-16): xlsx date cells
    // roundtrip through server-local time by product design, so this case is
    // extracted under three pinned zones — zero offset, positive-DST and
    // negative-DST representatives. The fixture pins input.tz per variant;
    // testees honor the same input key. Case ids carry the zone suffix.
    tzs: ["UTC", "Europe/Rome", "America/New_York"],
    input: {
      op_kind: "entity_scenario",
      rows: [
        {
          uuid: "u-1",
          code: "A-001",
          display_name: "Alpha, \"quoted\"",
          amount: 1234.5,
          created_at: "2026-06-15T10:00:00Z",
          valid_at: "2026-06-15T14:30:00Z",
          valid_tz: "Europe/Rome",
          enabled: true,
          price: 999.99,
          price_currency: "EUR",
          score: 0.2,
          ratio: 0.123,
          birthday: "2026-06-15",
        },
        {
          uuid: "u-2",
          code: "B-002",
          display_name: "Beta\nline",
          amount: null,
          created_at: "2026-06-16T10:00:00Z",
          valid_at: null,
          valid_tz: "America/New_York",
          enabled: false,
          price: 2500,
          price_currency: "USD",
          score: 0.875,
          ratio: null,
          birthday: null,
        },
      ],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=xlsx` }],
    },
  },
  {
    id: "happy/csv-en-gb-canonical",
    // Canonical csv serialization (export-formatting-engine lane, user-ratified
    // 2026-12-17): csv is a data surface — datetime/date serialize ISO-UTC
    // verbatim (the platform-canonical instant form, never zone-converted),
    // numbers raw-machine, null empty, quoting RFC 4180, CRLF endings, UTF-8
    // BOM. The case carries datetime-bearing rows INCLUDING an iana-toggle
    // column (valid_at): the toggle drives wall-time conversion in xlsx/html,
    // but csv never converts — the instant is the value. Multi-TZ variants
    // prove process independence: identical bytes under every zone.
    tzs: ["UTC", "Europe/Rome", "America/New_York"],
    input: {
      op_kind: "entity_scenario",
      rows: [
        {
          uuid: "u-1",
          code: "A-001",
          display_name: "Alpha, \"quoted\"",
          amount: 1234.5,
          created_at: "2026-06-15T10:00:00Z",
          valid_at: "2026-06-15T14:30:00Z",
          valid_tz: "Europe/Rome",
          enabled: true,
          price: 999.99,
          price_currency: "EUR",
          score: 0.2,
          ratio: 0.123,
          birthday: "2026-06-15",
        },
        {
          uuid: "u-2",
          code: "B-002",
          display_name: "Beta\nline",
          amount: null,
          created_at: "2026-06-16T22:45:30Z",
          valid_at: null,
          valid_tz: "America/New_York",
          enabled: false,
          price: 2500,
          price_currency: "USD",
          score: 0.875,
          ratio: null,
          birthday: null,
        },
      ],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const tzs = (def as { tzs?: string[] }).tzs ?? [undefined];
    for (const tz of tzs) {
      const input = tz ? { ...(def.input as object), tz } : def.input;
      // suffix shape fits the canonical case-id namespace ^[a-z0-9-]+/[a-z0-9-]+$ —
      // no separator characters outside the lowercase-dash alphabet
      const id = tz ? `${def.id}-${tz.toLowerCase().replace(/[/_]/g, "-")}` : def.id;
      const outcome = await executeExportScenario(input as never);
      cases.push({ id, input, outcome: maskExportVolatileDeep(outcome) });
      console.log(`extracted ${id}`);
    }
  }
  mkdirSync("golden/entity-export-engine", { recursive: true });
  writeFileSync(
    "golden/entity-export-engine/vectors.json",
    JSON.stringify({ surface: "entity-export-engine", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
