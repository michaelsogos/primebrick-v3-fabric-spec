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
  "fixture_module.entities.fixture_entity.singular": "Fixture Entity",
  "fixture_module.entities.fixture_entity.plural": "Fixture Entities",
};

const IT_DICT = {
  "fixture.uuid": "UUID",
  "fixture.code": "Codice",
  "fixture.display_name": "Nome visualizzato",
  "fixture.amount": "Importo",
  "fixture.created_at": "Creato il",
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
          valid_tz: "Europe/Rome",
        },
        {
          uuid: "u-2",
          code: "B-002",
          display_name: "Beta\nline",
          amount: null,
          created_at: "2026-06-16T10:00:00Z",
          valid_tz: "Europe/Rome",
        },
      ],
      export: { dict: IT_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=html&locale=it-IT` }],
    },
  },
  {
    id: "happy/xlsx-en-gb-table-semantics",
    input: {
      op_kind: "entity_scenario",
      rows: [
        {
          uuid: "u-1",
          code: "A-001",
          display_name: "Alpha, \"quoted\"",
          amount: 1234.5,
          created_at: "2026-06-15T10:00:00Z",
          valid_tz: "Europe/Rome",
        },
        {
          uuid: "u-2",
          code: "B-002",
          display_name: "Beta\nline",
          amount: null,
          created_at: "2026-06-16T10:00:00Z",
          valid_tz: "Europe/Rome",
        },
      ],
      export: { dict: EN_DICT },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=xlsx` }],
    },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeExportScenario(def.input as never);
    cases.push({ id: def.id, input: def.input, outcome: maskExportVolatileDeep(outcome) });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/entity-export-engine", { recursive: true });
  writeFileSync(
    "golden/entity-export-engine/vectors.json",
    JSON.stringify({ surface: "entity-export-engine", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
