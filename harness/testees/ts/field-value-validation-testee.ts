/**
 * field-value-validation-testee (TS reference) — thin stdin/stdout adapter
 * over the REAL validation machine (primebrick-v3-core field-validation.ts
 * checkEntityFields). Per testee-protocol.md: materialize tagged descriptors
 * into native values (bigint included), delegate, report outcomes verbatim.
 * Zero judgment here — the runner alone decides.
 */
import * as readline from "node:readline";
import { checkEntityFields } from "../../../../primebrick-v3-core/src/field-validation.ts";

function materialize(desc: unknown): unknown {
  if (typeof desc !== "object" || desc === null) return desc;
  const d = desc as { k?: string; v?: unknown };
  switch (d.k) {
    case "null": return null;
    case "bigint": return BigInt(d.v as string);
    case "number": return d.v;
    case "string": return d.v;
    case "bool": return d.v;
    case "array": return (d.v as unknown[]).map(materialize);
    case "object": {
      const o: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(d.v as Record<string, unknown>)) o[key] = materialize(sub);
      return o;
    }
    default: return desc;
  }
}

interface Req {
  id: string;
  op: "validate";
  input: { meta: Record<string, unknown>; entity: unknown; partial?: boolean; existing?: unknown };
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "validate") throw new Error(`unknown op ${req.op}`);
    const entity = materialize(req.input.entity) as Record<string, unknown>;
    const existing = req.input.existing !== undefined ? (materialize(req.input.existing) as Record<string, unknown>) : undefined;
    const issues = checkEntityFields(req.input.meta as never, entity, {
      partial: req.input.partial === true,
      existing,
    });
    resp = { id: req.id, ok: true, output: { v: { issues } } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
