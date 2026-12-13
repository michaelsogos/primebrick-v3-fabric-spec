/**
 * extract-schema-domain — capture the schema-domain + connection behavioral
 * contract from the reference implementation into golden/schema-domain/
 * vectors.json. Every case is EXECUTED through the real reference module
 * (and real PG for connection cases) — never assumed, never hand-written.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeSchemaDomainScenario } from "./schema-domain-fixture.ts";

const CASES: { id: string; kind: "resolve" | "configure" | "connection"; input: Record<string, unknown> }[] = [
  // ── resolve — the domain guard vocabulary ──────────────────────────────
  {
    id: "resolve/pinned-inside-domain",
    kind: "resolve",
    input: { domainSchemas: ["spec", "shared"], tableSchema: "shared", tableName: "items" },
  },
  {
    id: "resolve/unpinned-resolves-primary",
    kind: "resolve",
    input: { domainSchemas: ["spec", "shared"], tableName: "items" },
  },
  {
    id: "resolve/pinned-outside-domain-throws",
    kind: "resolve",
    input: { domainSchemas: ["spec"], tableSchema: "other", tableName: "items" },
  },
  {
    id: "resolve/no-domain-fallback-public",
    kind: "resolve",
    input: { tableName: "items" },
  },
  {
    id: "resolve/platform-shared-table-exempt",
    kind: "resolve",
    input: { domainSchemas: ["spec"], tableSchema: "public", tableName: "user_profiles" },
  },
  {
    id: "resolve/custom-shared-table-exempt",
    kind: "resolve",
    input: { domainSchemas: ["spec"], sharedTables: ["legacy_table"], tableSchema: "other", tableName: "legacy_table" },
  },
  {
    id: "resolve/pinned-primary-explicitly",
    kind: "resolve",
    input: { domainSchemas: ["spec", "shared"], tableSchema: "spec", tableName: "items" },
  },
  // ── configure — construction-time validation vocabulary ────────────────
  {
    id: "configure/empty-schemas-throws",
    kind: "configure",
    input: { schemas: [] },
  },
  {
    id: "configure/invalid-schema-name-throws",
    kind: "configure",
    input: { schemas: ["Bad-Name"] },
  },
  {
    id: "configure/invalid-shared-table-throws",
    kind: "configure",
    input: { schemas: ["spec"], sharedTables: ["Bad Table"] },
  },
  {
    id: "configure/happy-domain-shape",
    kind: "configure",
    input: { schemas: ["spec", "shared"], sharedTables: ["legacy_table"] },
  },
  // ── connection — live session behavior on real PG ─────────────────────
  {
    id: "connection/session-settings-live",
    kind: "connection",
    input: { schemas: ["spec"], statementTimeoutMs: 30000, applicationName: "fabric-spec-sd" },
  },
  {
    id: "connection/multi-schema-search-path",
    kind: "connection",
    input: { schemas: ["spec", "shared"], statementTimeoutMs: 45000, applicationName: "fabric-spec-sd" },
  },
];

async function main() {
  const cases = [];
  for (const c of CASES) {
    const outcome = await executeSchemaDomainScenario({ kind: c.kind, input: c.input });
    // input carries the full scenario body — the harness driver forwards it
    // verbatim to any-language testees (uniform scenario-surface doctrine).
    cases.push({ id: c.id, input: { kind: c.kind, input: c.input }, outcome });
    console.log(`extracted ${c.id}: ${outcome.kind}`);
  }
  mkdirSync("golden/schema-domain", { recursive: true });
  const vectors = {
    surface: "schema-domain",
    version: 1,
    generated_by: "tools/extract-schema-domain.ts",
    cases,
  };
  writeFileSync("golden/schema-domain/vectors.json", JSON.stringify(vectors, null, 2) + "\n");
  console.log(`golden/schema-domain/vectors.json written — ${cases.length} cases`);
}

main();
