/** secret-vault-reader fixture — shared TS execution path for extraction and testee.
 * Live PG (write-path doctrine): reset schema, arrange rows, execute the REAL reader. */
import pg from "../../primebrick-dal-v3/node_modules/pg/lib/index.js";
import { SecretVaultReader } from "../../primebrick-v3-sdk/dist/secrets/secret-vault.js";
import { MessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";
import { writeConnectionString } from "./write-fixture.js";

export const VAULT_SCHEMA = "fabric_spec_vault";
export const VAULT_REF = { scope: "global", name: "service_message_key_material" };
const PART_A = "fixture-part-a";
const GEN1 = "FIXTURE-FAKE-part-b-gen-1";
const GEN2 = "FIXTURE-FAKE-part-b-gen-2";

async function resetVaultSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS "${VAULT_SCHEMA}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${VAULT_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE "${VAULT_SCHEMA}".secret_vault_generations (
      scope         text NOT NULL,
      name          text NOT NULL,
      generation    bigint NOT NULL,
      material      text NOT NULL,
      rotated_at    timestamptz NOT NULL DEFAULT now(),
      crypto_scheme text NOT NULL DEFAULT 'raw-v1',
      PRIMARY KEY (scope, name, generation)
    )
  `);
}

async function insertRow(pool: pg.Pool, scope: string, name: string, generation: number, material: string): Promise<void> {
  await pool.query(
    `INSERT INTO "${VAULT_SCHEMA}".secret_vault_generations (scope, name, generation, material) VALUES ($1, $2, $3, $4)`,
    [scope, name, generation, material],
  );
}

function b64(key: Buffer | Uint8Array | null): string | null { return key ? Buffer.from(key).toString("base64url") : null; }

export async function executeVaultReaderScenario(input: { scenario: string }): Promise<unknown> {
  if (input.scenario === "invalid-schema-throws") {
    try {
      new SecretVaultReader({ pool: null as never, schema: "bad;drop" });
      return { threw: false };
    } catch (error) {
      return { threw: true, error_message: (error as Error).message };
    }
  }
  const pool = new pg.Pool({ connectionString: writeConnectionString(), max: 1 });
  try {
    await resetVaultSchema(pool);
    const s = input.scenario;
    if (s === "read-window-two-generations" || s === "reader-feeds-message-key-provider") {
      // inverse insertion order — the ORDER BY DESC is what makes row[0] the max
      await insertRow(pool, VAULT_REF.scope, VAULT_REF.name, 2, GEN2);
      await insertRow(pool, VAULT_REF.scope, VAULT_REF.name, 1, GEN1);
    } else if (s === "read-single-generation") {
      await insertRow(pool, VAULT_REF.scope, VAULT_REF.name, 1, GEN1);
    } else if (s === "unknown-ref-returns-null") {
      await insertRow(pool, "other-scope", "other_name", 1, GEN1);
    } else if (s !== "empty-vault-returns-null") {
      throw new Error(`unknown scenario ${s}`);
    }
    const reader = new SecretVaultReader({ pool, schema: VAULT_SCHEMA });
    if (s === "reader-feeds-message-key-provider") {
      // exact boot wiring one-liner: provider fed by the direct-DAL reader
      const provider = new MessageKeyProvider(() => reader.readGenerations(VAULT_REF), PART_A, 60_000);
      await provider.refresh();
      const current = provider.currentKey();
      return {
        ready: provider.ready(),
        generation: current ? current.generation : null,
        key: current ? b64(current.key) : null,
      };
    }
    return { outcome: await reader.readGenerations(VAULT_REF) };
  } finally {
    await pool.end();
  }
}
