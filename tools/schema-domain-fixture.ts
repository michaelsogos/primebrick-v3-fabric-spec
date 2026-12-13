/**
 * schema-domain-fixture — the ONE shared scenario-execution path for the
 * schema-domain + connection behavioral surface. Used by BOTH the extractor
 * and the TS reference testee — divergence is condemned by construction.
 *
 * Two scenario families:
 * - resolve/configure: pure resolution logic + guard error vocabulary,
 *   executed against the reference module directly (process state is reset
 *   per scenario — the domain is a deliberate global).
 * - connection: live PG behavior — a real Dal is constructed with the
 *   declared config and the session settings are READ BACK with SHOW on a
 *   pooled connection (fixture introspection: same-process measurement of
 *   the real object, never a re-implementation).
 *
 * Outcome shape: { kind: "returned", value } | { kind: "thrown", error, error_code }.
 */
import { configureSchemaDomain, resetSchemaDomain, resolveEntitySchema } from "../../primebrick-dal-v3/dist/meta/schema-domain.js";
import { Dal } from "../../primebrick-dal-v3/dist/dal/dal.js";
import { writeConnectionString } from "./write-fixture.ts";

export interface SchemaDomainScenario {
  kind: "resolve" | "configure" | "connection";
  input: Record<string, unknown>;
}

function formatThrown(e: unknown): { kind: "thrown"; error: string; error_code: string | null } {
  const err = e as Error & { code?: string };
  return { kind: "thrown", error: `${err.name}: ${err.message}`, error_code: err.code ?? null };
}

export async function executeSchemaDomainScenario(scenario: SchemaDomainScenario): Promise<Record<string, unknown>> {
  resetSchemaDomain();
  try {
    if (scenario.kind === "configure") {
      const input = scenario.input as { schemas?: unknown; sharedTables?: unknown };
      try {
        const domain = configureSchemaDomain(input.schemas as never, (input.sharedTables as never) ?? []);
        return {
          kind: "returned",
          value: {
            primary: domain.primary,
            allowed: [...domain.allowed],
            sharedTables: [...domain.sharedTables].sort(),
          },
        };
      } catch (e) {
        return formatThrown(e);
      } finally {
        resetSchemaDomain();
      }
    }

    if (scenario.kind === "resolve") {
      const input = scenario.input as {
        domainSchemas?: string[];
        sharedTables?: string[];
        tableSchema?: string;
        tableName?: string;
      };
      try {
        if (input.domainSchemas) configureSchemaDomain(input.domainSchemas, input.sharedTables ?? []);
        const resolved = resolveEntitySchema({ tableSchema: input.tableSchema, tableName: input.tableName });
        return { kind: "returned", value: { resolved } };
      } catch (e) {
        return formatThrown(e);
      } finally {
        resetSchemaDomain();
      }
    }

    if (scenario.kind === "connection") {
      const input = scenario.input as {
        schemas: string[];
        statementTimeoutMs?: number;
        applicationName?: string;
      };
      const dal = new Dal({
        connectionString: writeConnectionString(),
        schemas: input.schemas,
        statementTimeoutMs: input.statementTimeoutMs,
        applicationName: input.applicationName,
        max: 1,
      } as never);
      try {
        // fixture introspection — the pool is compile-time private but this
        // IS the real object's live session, never a re-implementation.
        const pool = (dal as never as { pool: { query(q: string): Promise<{ rows: Record<string, unknown>[] }> } }).pool;
        const show = async (setting: string) =>
          (await pool.query(`SHOW ${setting}`)).rows[0]?.[setting] ?? null;
        return {
          kind: "returned",
          value: {
            search_path: await show("search_path"),
            statement_timeout: await show("statement_timeout"),
            application_name: await show("application_name"),
          },
        };
      } finally {
        await dal.close();
      }
    }

    throw new Error(`unknown scenario kind ${scenario.kind}`);
  } finally {
    resetSchemaDomain();
  }
}
