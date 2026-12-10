/**
 * sql-testee-corrupted — the honest wrong port: a naive hand-written SQL
 * generator of the kind a hurried porter produces. No conflict-reporting
 * CTE, no version guard, HARD delete, no temp-table bulk strategy, literal
 * RETURNING *. It answers ok:true with plausible-looking SQL — the harness
 * must condemn it with byte-mismatch evidence, never with a crash.
 */
import * as readline from "node:readline";

interface Req {
  id: string;
  op: "sql-generate";
  input: { entity: string; operation: string; args: Record<string, { k: string; v?: unknown }> };
}

const str = (d: { v?: unknown }) => String(d?.v ?? "");

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    const { operation, args } = req.input;
    const steps: { sql: string; params: unknown[] }[] = [];
    if (operation === "add") {
      const v = (args.values as never as { v: Record<string, { k: string; v?: unknown }> }).v;
      steps.push({
        sql: `INSERT INTO "boilerplate"."test_items" ("name", "note", "enabled") VALUES ($1, $2, $3) RETURNING *`,
        params: [v.name, v.note, v.enabled],
      });
    } else if (operation === "update") {
      const p = (args.payload as never as { v: Record<string, { k: string; v?: unknown }> }).v;
      steps.push({
        sql: `UPDATE "boilerplate"."test_items" SET "name" = $1 WHERE "uuid" = $2 RETURNING *`,
        params: [p.name, p.uuid],
      });
    } else if (operation === "delete") {
      const m = (args.match as never as { v: Record<string, { k: string; v?: unknown }> }).v;
      // the classic porting bug: physical delete instead of soft delete
      steps.push({
        sql: `DELETE FROM "boilerplate"."test_items" WHERE "uuid" = $1`,
        params: [m.uuid],
      });
    } else if (operation === "findByUUID") {
      steps.push({
        sql: `SELECT * FROM "boilerplate"."test_items" WHERE "uuid" = $1`,
        params: [args.uuid],
      });
    } else if (operation === "findAll") {
      steps.push({ sql: `SELECT * FROM "boilerplate"."test_items"`, params: [] });
    } else if (operation === "addMany") {
      const rows = (args.rows as never as { v: { v: Record<string, { k: string; v?: unknown }> }[] }).v;
      const vals = rows.map((r, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(", ");
      steps.push({
        sql: `INSERT INTO "boilerplate"."test_items" ("name", "note", "enabled") VALUES ${vals} RETURNING *`,
        params: rows.flatMap((r) => [r.v.name, r.v.note, r.v.enabled]),
      });
    } else if (operation === "updateMany" || operation === "deleteMany") {
      steps.push({
        sql: `-- naive per-row loop, not captured`,
        params: [],
      });
    } else {
      throw new Error(`unknown operation ${operation}`);
    }
    resp = { id: req.id, ok: true, output: { k: "sql-transcript", v: steps } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
