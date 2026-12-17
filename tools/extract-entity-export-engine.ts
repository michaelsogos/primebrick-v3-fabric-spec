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

const NUMERIC_ROWS = [
  {
    uuid: "u-1",
    code: "A-001",
    display_name: "Alpha",
    created_at: "2026-06-15T10:00:00Z",
    valid_at: "2026-06-15T14:30:00Z",
    valid_tz: "Europe/Rome",
    birthday: "2026-09-15",
    amount: 1234.5,
    ratio: 0.125,
    score: 0.2,
    price: 999.99,
    price_currency: "EUR",
  },
  {
    uuid: "u-2",
    code: "B-002",
    display_name: "Beta",
    created_at: "2026-06-16T22:45:30Z",
    valid_at: "2026-06-15T14:30:00Z",
    valid_tz: "America/New_York",
    birthday: "2026-09-15",
    amount: 2500.75,
    ratio: 0.5,
    score: 0.075,
    price: 2500,
    price_currency: "USD",
  },
];

const PATTERN_ROWS = [
  {
    uuid: "u-1",
    code: "A-001",
    display_name: "Alpha",
    created_at: "2026-06-15T10:00:00Z",
    valid_at: "2026-06-15T14:30:00Z",
    valid_tz: "Europe/Rome",
    birthday: "2026-09-15",
    // currency-sibling values present: the census includes the uom-linked
    // price column and its derivation reads the row currency per-row —
    // pattern rows are realistic complete rows, not minimal fragments.
    price: 999.99,
    price_currency: "EUR",
  },
  {
    uuid: "u-2",
    code: "B-002",
    display_name: "Beta",
    created_at: "2026-06-16T22:45:30Z",
    // SAME instant as u-1 on purpose: the per-row iana proof — identical input,
    // different rendered bytes driven purely by each row's own valid_tz.
    valid_at: "2026-06-15T14:30:00Z",
    valid_tz: "America/New_York",
    birthday: "2026-09-15",
    price: 2500,
    price_currency: "USD",
  },
];

// Dev pattern overrides (export-formatting-engine lane Fase 3a — F6/F7
// ratified): valid_at per-row source-iana conversion, created_at naked (UTC
// components always — no arbitrary ambient zone), birthday textual month on
// the civil date (September — exercises the en-GB `Sept` 4-letter trap).
const PATTERN_FORMATS = {
  fields: {
    valid_at: { pattern: "dd/MM/yyyy HH:mm:{iana}" },
    created_at: { pattern: "yyyy-MM-dd HH:mm" },
    birthday: { pattern: "dd MMM yyyy" },
  },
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
  {
    id: "happy/csv-en-gb-pattern-zone-grammar",
    // Multi-TZ: pattern rendering must be process-tz independent by
    // construction — conversion comes ONLY from the declared zone suffix.
    tzs: ["UTC", "Europe/Rome", "America/New_York"],
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: { dict: EN_DICT, formats: PATTERN_FORMATS },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/xlsx-it-it-pattern-numfmt-culture",
    // xlsx pattern conversion (F7 ratified): typed cells + LDML→numFmt
    // conversion + culture pinning `[$-it-IT]` on textual-month formats —
    // probe-proven on real Excel. Multi-TZ for process independence.
    tzs: ["UTC", "Europe/Rome", "America/New_York"],
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: { dict: IT_DICT, formats: PATTERN_FORMATS },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=xlsx&locale=it-IT` }],
    },
  },
  {
    id: "happy/html-it-it-pattern-culture",
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: { dict: IT_DICT, formats: PATTERN_FORMATS },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=html&locale=it-IT` }],
    },
  },
  {
    id: "happy/csv-en-gb-pattern-offset",
    // Fixed-offset conversion declared in the pattern: 10:00Z +02:00 = 12:00.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { created_at: { pattern: "dd/MM/yyyy HH:mm:{+02:00}" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-iana-without-sibling",
    // `{iana}` on a column with no meta-derived timezoneField — construction
    // error, never silent (F6 ratified). created_at has no iana sibling.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { created_at: { pattern: "dd/MM/yyyy HH:mm:{iana}" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/csv-en-gb-pattern-token-forms",
    // The FULL token grammar measured, one case five facts (SPEC-CHAPTER
    // coverage): year2 `yy`, long-month MMMM, negative fixed offset,
    // quoted literals ('at' — letters that unquoted would be typo-guard
    // errors), and the ICU '' escape inside quotes ('o''clock' renders
    // o'clock — the apostrophe survives). Multi-TZ pinned: rendering is
    // process-tz independent by construction.
    tzs: ["UTC", "Europe/Rome", "America/New_York"],
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: {
          fields: {
            created_at: { pattern: "yy/MM/dd" },
            valid_at: { pattern: "MMMM dd yyyy 'at' HH 'o''clock':{-05:00}" },
            birthday: { pattern: "dd MMMM yyyy" },
          },
        },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-invalid-iana",
    // A zone suffix that is not a real IANA name — construction error at
    // export construction, never a mid-stream failure.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { created_at: { pattern: "dd/MM/yyyy:{Not/AZone}" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-on-string-column",
    // Pattern declared on a non-datetime-family column (code is string) —
    // the Fase-3a surface is datetime-family only, loudly.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { code: { pattern: "dd/MM/yyyy" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-no-tokens",
    // Punctuation-only pattern — no date tokens at all is a construction
    // error, never an echo of literals.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { created_at: { pattern: "//--" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-zone-on-dateonly",
    // A zone suffix on a civil-date column is meaningless — a calendar date
    // belongs to no timezone. Construction error, never silent.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { birthday: { pattern: "dd/MM/yyyy:{Europe/Rome}" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/csv-pattern-numeric-invariant",
    // THE F8 ratification proof: the probe carries locale=it-IT on purpose —
    // naked numeric patterns in csv render CULTURE-INVARIANT regardless of
    // the request culture. The bytes are the ETL truth: `#,##0.00` renders
    // invariant en-shape (comma grouping — RFC4180 quoting carries it),
    // `#0.00` is the bank-file shape, `0%` multiplies by 100 ICU-style.
    // ratio 0.125 measures round-half-up explicitly (exact in binary FP).
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: IT_DICT,
        formats: {
          fields: {
            amount: { pattern: "#,##0.00" },
            ratio: { pattern: "#0.00" },
            score: { pattern: "0%" },
          },
        },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv&locale=it-IT` }],
    },
  },
  {
    id: "happy/csv-pattern-numeric-declared-culture",
    // The commercialista proof: `:{it-IT}` forces the declared culture even
    // in csv and even in an en-GB request — amount renders `1.234,50` while
    // the naked sibling column renders invariant alongside: declared culture
    // owns exactly its own column, never the row.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: {
          fields: {
            amount: { pattern: "#,##0.00:{it-IT}" },
            ratio: { pattern: "#0.00" },
          },
        },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "happy/html-pattern-numeric-culture",
    // html is the human document: the naked pattern renders in the REQUEST
    // culture (it-IT — comma decimal, dot grouping), and `:{raw}` forces
    // invariant even here — price row u-2 proves invariant grouping `2,500.00`
    // inside the Italian document. price is currency-meta: a pattern without
    // the currency token renders it as a plain number — the dev owns the
    // structure, always.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: IT_DICT,
        formats: {
          fields: {
            amount: { pattern: "#,##0.00" },
            price: { pattern: "#,##0.00:{raw}" },
          },
        },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=html&locale=it-IT` }],
    },
  },
  {
    id: "happy/xlsx-pattern-numeric-numfmt",
    // xlsx conversion is mechanical: typed numeric cells always, the pattern
    // becomes the numFmt byte-exactly; `0%` is a native numFmt; the currency
    // token resolves per-row — naked in xlsx resolves INVARIANT = ISO code
    // literals (the data-surface culture), EUR on u-1, USD on u-2.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: {
          fields: {
            amount: { pattern: "#,##0.00" },
            score: { pattern: "0%" },
            price: { pattern: "#,##0.00 ¤" },
          },
        },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=xlsx` }],
    },
  },
  {
    id: "denial/numeric-pattern-scientific",
    // Scientific notation is outside the closed subset — construction error,
    // never a silent pass-through.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { amount: { pattern: "0.00E0" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/numeric-pattern-currency-on-plain",
    // The currency token on a column without currency meta — there is no
    // per-row currency data to resolve, ever. Construction error.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { amount: { pattern: "#,##0.00 ¤" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/numeric-pattern-culture-not-measured",
    // `de-DE` is a structurally valid BCP-47 tag but outside the measured
    // culture set — the honest extensibility contract: adding a culture
    // means measuring the reference, never a silent fallback.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { amount: { pattern: "#,##0.00:{de-DE}" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/numeric-pattern-on-datetime-column",
    // The inverse type-applicability proof: a numeric pattern on a datetime
    // column — the grammar families are disjoint and the type decides loudly.
    input: {
      op_kind: "entity_scenario",
      rows: NUMERIC_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { created_at: { pattern: "#,##0.00" } } },
      },
      probes: [{ method: "GET", path: `${BASE}/export?file_type=csv` }],
    },
  },
  {
    id: "denial/pattern-time-token-on-dateonly",
    // The dev trap made loud: lowercase `mm` (minutes) on a civil-date column —
    // time tokens on dateonly are a construction error, never a fake-midnight.
    input: {
      op_kind: "entity_scenario",
      rows: PATTERN_ROWS,
      export: {
        dict: EN_DICT,
        formats: { fields: { birthday: { pattern: "dd/mm/yyyy" } } },
      },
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
