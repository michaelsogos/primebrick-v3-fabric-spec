/**
 * dal-error-mapping-testee (TS reference) — thin stdin/stdout adapter over
 * the REAL reference implementation under test: `mapDalError` from the sdk
 * errors module. Inputs are data-shaped error facts exactly like the
 * extraction authored them; the adapter materializes structural error
 * objects (object-with-code — what node-pg and the DalError classes carry)
 * and reports the mapper outcome. Zero judgment here — the runner alone
 * decides.
 */
import * as readline from "node:readline";
import { mapDalError } from "../../../../primebrick-v3-sdk/src/errors/dal-error-mapper.ts";

interface Req { id: string; op: string; input: { error: Record<string, unknown>; instance?: string } }

function buildError(input: Record<string, unknown>): unknown {
  if (input.non_error === "string") return "a bare string failure";
  if (input.non_error === "null-object") return null;
  const err = new Error((input.message as string) ?? "") as Error & { code?: string; detail?: unknown };
  if (input.code !== undefined) err.code = input.code as string;
  if (input.detail !== undefined) err.detail = input.detail;
  return err;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "map") throw new Error(`unsupported op ${req.op}`);
    const err = buildError(req.input.error ?? {});
    const mapped = mapDalError(err, req.input.instance);
    resp = { id: req.id, ok: true, output: { k: "outcome", v: mapped ?? null } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
