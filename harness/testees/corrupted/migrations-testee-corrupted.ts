/**
 * migrations-testee-corrupted — the honest wrong port: a naive hand-written
 * migration runner of the kind a hurried porter produces. No manifest
 * verification, no first-boot guard, no review gate, no per-patch
 * transaction, no registry bookkeeping — just "apply the .sql files in
 * order". It answers ok:true with plausible-looking outcome shapes — the
 * harness must condemn it with drift evidence on the guard/tamper/atomicity
 * vectors, never a crash.
 */
import * as readline from "node:readline";
import { makePool, resetMigSchema, MIG_SCHEMA, type Scenario } from "../../../tools/migrations-fixture.ts";

interface Req {
  id: string;
  op: "migrations-run";
  input: Scenario;
}

const pool = makePool();

async function naiveRun(scenario: Scenario): Promise<unknown> {
  await resetMigSchema(pool);
  // naive: the porter knows a schema must exist — but nothing about the
  // registry table, advisory locks, or bootstrap discipline the real
  // engine enforces
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "${MIG_SCHEMA}"`);
  const applied: string[] = [];
  const failed: { patch_name: string; error: string }[] = [];
  // naive: arrange_runs ignored entirely — the porter never understood why
  // prior state matters. Only the measured run's patches are applied.
  for (const p of scenario.scenario[scenario.scenario.length - 1]!.patches) {
    try {
      await pool.query(p.sql); // naive: no transaction, no pragma parsing
      applied.push(p.name);
    } catch (e) {
      failed.push({ patch_name: p.name, error: e instanceof Error ? e.message : String(e) });
      break; // naive: stop at first error but leave prior patches in place
    }
  }
  await resetMigSchema(pool);
  // naive outcome shape: hand-assembled, no registry, no security events
  return {
    kind: failed.length ? "thrown" : "returned",
    ...(failed.length ? { error: failed[0]!.error } : { result: { mode: "apply", applied, pendingReview: [], skipped: [] } }),
    registry: [],
  };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "migrations-run") throw new Error(`unknown op ${req.op}`);
    const outcome = await naiveRun(req.input);
    resp = { id: req.id, ok: true, output: { k: "migration-outcome", v: outcome } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
await pool.end();
process.exit(0);
