/**
 * entity-export-fixture — the ONE shared scenario-execution path for the
 * entity export engine contract (W16c). Used by BOTH the golden extractor
 * and the reference testee: divergence condemned by construction.
 *
 * REAL HTTP on the actual makeEntityRouter/createHttpServer stack. Responses
 * capture headers explicitly because export is a binary/download surface;
 * xlsx bodies are projected to stable end-user semantics, never raw volatile
 * zip bytes.
 */
import { createHttpServer } from "../../primebrick-v3-sdk/dist/http/http-server.js";
import { makeEntityRouter } from "../../primebrick-v3-sdk/dist/http/entity-router.js";
import { initAuthConfig, loadAuthConfig } from "../../primebrick-v3-sdk/dist/auth/auth-config-cache.js";
import { serializeAuthUserToHeaders } from "../../primebrick-v3-sdk/dist/auth/auth-user-serializer.js";
import ExcelJS from "../../primebrick-v3-sdk/node_modules/exceljs/excel.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const FIXTURE_AUTH_CONFIG = { mode: "GATEWAY", gateway: { headers: {} } };
const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "entity-export");

let authReady = false;
async function ensureAuthConfig(): Promise<void> {
  if (authReady) return;
  initAuthConfig({ load: async () => FIXTURE_AUTH_CONFIG } as never);
  await loadAuthConfig();
  authReady = true;
}

function fixtureAdmin(): any {
  return {
    id: "u-admin-1",
    idp_code: "loc",
    email: "admin@example.com",
    name: "Fixture Admin",
    roles: ["admin"],
    permissions: new Set<string>(),
    isAdmin: true,
    isSystem: false,
    idp_org: "org-1",
    idp_username: "fixture.admin",
  };
}

export interface ExportScenarioInput {
  op_kind: "entity_scenario";
  permissions?: Record<string, string[] | false>;
  rows?: Record<string, unknown>[];
  export?: {
    columns?: string[];
    entity_labels?: { singular: string; plural: string };
    dict?: Record<string, string>;
    formats?: { fields?: Record<string, { pattern?: string }> };
  };
  probes?: { method: string; path: string; body?: unknown }[];
}

/** Fixture meta deliberately exercises the derivations that are user-visible:
 * number/datetime metadata, datetime_iana_toggle helper exclusion, audit and
 * version exclusion. Template columns are the visible export surface. */
export function fixtureExportMeta() {
  return {
    entities_ns: "fixture_module",
    uid: "uuid",
    columns: [
      { key: "uuid", type: "string", order: 1, label_key: "fixture.uuid" },
      { key: "code", type: "string", order: 2, label_key: "fixture.code" },
      { key: "display_name", type: "string", order: 3, label_key: "fixture.display_name" },
      { key: "amount", type: "number", order: 4, label_key: "fixture.amount" },
      { key: "created_at", type: "datetime", order: 5, label_key: "fixture.created_at" },
      {
        key: "valid_at",
        type: "datetime",
        order: 6,
        label_key: "fixture.valid_at",
        datetime_iana_toggle: { record_iana_field: "valid_tz" },
      },
      { key: "valid_tz", type: "string", order: 7, label_key: "fixture.valid_tz" },
      // derivation-exercise surface (export-formatting-engine lane Fase 2):
      // each column exercises ONE meta-driven derivation the export engine
      // must perform with zero dev declaration.
      { key: "enabled", type: "boolean", order: 8, label_key: "fixture.enabled" },
      {
        key: "price",
        type: "number",
        order: 9,
        label_key: "fixture.price",
        uom: { kind: "currency", field: "price_currency" },
        pg_type: "numeric(12,2)",
      },
      { key: "price_currency", type: "string", order: 10, label_key: "fixture.price_currency" },
      {
        key: "score",
        type: "number",
        order: 11,
        label_key: "fixture.score",
        uom: { kind: "percent" },
        pg_type: "numeric(5,4)",
      },
      { key: "ratio", type: "number", order: 12, label_key: "fixture.ratio", pg_type: "numeric(10,3)" },
      { key: "birthday", type: "date", order: 13, label_key: "fixture.birthday" },
      { key: "version", type: "number", order: 20, label_key: "fixture.version" },
      { key: "created_by", type: "string", order: 9, label_key: "fixture.created_by" },
    ],
  };
}

function makeEchoService(rows: Record<string, unknown>[]) {
  return {
    list: async (query: unknown) => ({ echo: "list", query }),
    stream: async function* () {
      for (const row of rows) yield row;
    },
    get: async (uuid: string) => ({ echo: "get", uuid }),
    create: async (entity: unknown) => ({ echo: "create", entity }),
    update: async (uuid: string, entity: unknown) => ({ echo: "update", uuid, entity }),
    delete: async (uuid: string, version: number) => ({ echo: "delete", uuid, version }),
    clonable: false,
    auditable: false,
  };
}

const EXPORT_PERMISSIONS: Record<string, string[]> = {
  meta: ["fixture_entity.meta"],
  list: ["fixture_entity.list"],
  export: ["fixture_entity.export"],
  get: ["fixture_entity.get"],
  create: ["fixture_entity.create"],
  update: ["fixture_entity.update"],
  delete: ["fixture_entity.delete"],
};

function buildHandler(input: ExportScenarioInput) {
  const rows = input.rows ?? [];
  const xlsxTemplate = path.join(FIXTURE_DIR, "template.xlsx");
  const htmlTemplate = path.join(FIXTURE_DIR, "template.html");
  const dict = input.export?.dict ?? {};
  return makeEntityRouter({
    entityName: "fixture_entity",
    service: makeEchoService(rows) as never,
    permissions: { ...EXPORT_PERMISSIONS, ...(input.permissions ?? {}) } as never,
    meta: fixtureExportMeta() as never,
    export: {
      // The fixture entity's dev explicitly exports the full census INCLUDING
      // the iana-helper valid_tz — the export exists to exercise the toggle
      // surface end-to-end, so the tz column is a first-class export citizen
      // here (label resolution, verbatim values). input.export.columns still
      // overrides per-case.
      columns: input.export?.columns ?? [
        'uuid', 'code', 'display_name', 'amount', 'created_at', 'valid_at', 'valid_tz',
        'enabled', 'price', 'price_currency', 'score', 'ratio', 'birthday',
      ],
      ...(input.export?.entity_labels ? { entityLabels: input.export.entity_labels } : {}),
      ...(input.export?.formats ? { formats: input.export.formats } : {}),
      templates: { xlsx: xlsxTemplate, html: htmlTemplate },
      dictResolver: async () => dict,
    } as never,
  });
}

function canonicalDate(value: Date): string {
  return value.toISOString().slice(0, 19);
}

function normalizeCell(cell: ExcelJS.Cell): unknown {
  const value = cell.value as unknown;
  const numFmt = (cell as unknown as { numFmt?: string }).numFmt;
  const out: Record<string, unknown> = {};
  if (value instanceof Date) {
    out.kind = "date";
    out.value = canonicalDate(value);
  } else if (typeof value === "number") {
    out.kind = "number";
    out.value = value;
  } else if (typeof value === "boolean") {
    out.kind = "boolean";
    out.value = value;
  } else if (value === null || value === undefined) {
    out.kind = "blank";
    out.value = null;
  } else {
    const text = String(value);
    if (text === "") {
      // Empty-string and absent xlsx cells render identically to the end
      // user; the canonical projection treats both as blank.
      out.kind = "blank";
      out.value = null;
    } else {
      out.kind = "string";
      out.value = text;
    }
  }
  if (numFmt && numFmt !== "General") out.number_format = numFmt;
  return out;
}

function normalizeTable(table: any): unknown {
  const model = table.model ?? table.table ?? table;
  const style = model.style ?? {};
  return {
    name: model.name,
    display_name: model.displayName,
    ref: model.tableRef ?? model.ref,
    header_row: model.headerRow === true,
    totals_row: model.totalsRow === true,
    auto_filter_ref: model.autoFilterRef ?? null,
    columns: (model.columns ?? []).map((c: any) => c.name),
    style: {
      theme: style.theme ?? style.name ?? null,
      show_first_column: style.showFirstColumn === true,
      show_last_column: style.showLastColumn === true,
      show_row_stripes: style.showRowStripes === true,
      show_column_stripes: style.showColumnStripes === true,
    },
  };
}

/** Stable end-user projection of an xlsx workbook. Deliberately excludes zip
 * entry timestamps, core properties and XML serialization details: those are
 * implementation bytes, not user-visible contract. */
export async function xlsxSemantics(buffer: Buffer): Promise<unknown> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  return {
    sheet_names: workbook.worksheets.map((ws) => ws.name),
    worksheets: workbook.worksheets.map((ws) => ({
      name: ws.name,
      rows: (() => {
        const rows: unknown[] = [];
        ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
          rows.push({
            row: rowNumber,
            cells: Array.from({ length: ws.columnCount }, (_, i) => normalizeCell(row.getCell(i + 1))),
          });
        });
        return rows;
      })(),
      tables: (() => {
        try {
          return ((ws as any).getTables?.() ?? []).map((t: any) => normalizeTable(t));
        } catch {
          return [];
        }
      })(),
    })),
  };
}

const EXPORT_TS_RE = /\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/g;

/** Positional volatile masking for export filenames. Kept runner-side by the
 * harness; extraction stores outcomes already masked per-case. */
export function maskExportVolatileDeep(value: unknown): unknown {
  const stamps = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      return v.replace(EXPORT_TS_RE, (m) => {
        if (!stamps.has(m)) stamps.set(m, `<export-ts-${stamps.size + 1}>`);
       
        return stamps.get(m)!;
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) out[k] = walk(child);
      return out;
    }
    return v;
  };
  return walk(value);
}

async function captureResponse(response: Response): Promise<unknown> {
  const headers: Record<string, string> = {};
  for (const key of ["content-type", "content-disposition"]) {
    const value = response.headers.get(key);
    if (value !== null) headers[key] = value;
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = headers["content-type"] ?? "";
  if (response.status === 200 && contentType.includes("spreadsheetml.sheet")) {
    return { status: response.status, headers, body_kind: "xlsx_semantics", body: await xlsxSemantics(bytes) };
  }
  const text = bytes.toString("utf8");
  try {
    return { status: response.status, headers, body_kind: "json", body: JSON.parse(text) };
  } catch {
    return { status: response.status, headers, body_kind: "text", body: text };
  }
}

export async function executeExportScenario(input: ExportScenarioInput): Promise<unknown> {
  // Timezone pinning (user-ratified multi-TZ doctrine 2026-12-16): since the
  // xlsx-tz lane fix the pipeline is process-tz independent BY CONTRACT — the
  // pinned variants exist to PROVE it: any future tz-leak into the write path
  // surfaces as variant drift across the byte-identical expected values.
  // Every scenario
  // pins input.tz — UTC when undeclared — for the whole execution; the
  // process value is restored afterwards. Extraction declares tz-variant
  // sets for the sensitive cases, so the golden measures the reference
  // under several zones, never whatever the extraction machine happened
  // to be. Runtime mutation is the verified mechanism on both runtimes
  // (bun process.env.TZ, python tzset in the testee).
  const tz = (input as { tz?: string }).tz ?? "UTC";
  const prevTz = process.env.TZ;
  process.env.TZ = tz;
  try {
    return await executeExportScenarioInner(input);
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
}

async function executeExportScenarioInner(input: ExportScenarioInput): Promise<unknown> {
  await ensureAuthConfig();
  const identityHeaders = serializeAuthUserToHeaders(fixtureAdmin(), FIXTURE_AUTH_CONFIG as never);
  const server = await createHttpServer({
    port: 0,
    serviceName: "fixture-service",
    serviceVersion: "0.0.0-fixture",
    serviceUrl: "http://fixture-service.local",
    routeHandler: buildHandler(input) as never,
    internalProvenance: "off",
  });
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const responses = [];
    for (const probe of input.probes ?? []) {
      const response = await fetch(`http://127.0.0.1:${port}${probe.path}`, {
        method: probe.method,
        headers: { "content-type": "application/json", ...identityHeaders } as never,
        body: probe.body !== undefined ? JSON.stringify(probe.body) : undefined,
      } as never);
      responses.push(await captureResponse(response));
    }
    return { kind: "returned", responses };
  } finally {
    server.close();
  }
}
