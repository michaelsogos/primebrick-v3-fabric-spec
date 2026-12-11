/**
 * meta-testee-corrupted — the honest wrong port: a naive hand-assembled
 * /meta object of the kind a hurried porter produces. Actions not derived
 * from the registered ops (everything enabled), column defaults drifted,
 * display template hand-invented. It answers ok:true with plausible-looking
 * meta — the harness must condemn it with byte-drift evidence, never a crash.
 */
import * as readline from "node:readline";
import { readFileSync } from "node:fs";

interface Req {
  id: string;
  op: "meta-serve";
  input: { entity: string };
}

function naiveMeta(): unknown {
  // a naive porter reads the shape and re-assembly it by hand — realistically
  // close, semantically wrong in the derived parts
  const golden = JSON.parse(readFileSync("golden/meta/test_item.json", "utf8"));
  const meta = structuredClone(golden.meta) as Record<string, unknown>;
  // classic drift 1: actions all enabled — derivation from registered ops ignored
  const actions = meta.actions as Record<string, { enabled?: boolean }> | undefined;
  if (actions) for (const k of Object.keys(actions)) actions[k]!.enabled = true;
  // classic drift 2: first column order hand-alphabetized instead of declared order
  const columns = meta.columns as { order?: number }[] | undefined;
  if (columns && columns.length > 1) columns.reverse();
  return meta;
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line) as Req;
  let resp: unknown;
  try {
    if (req.op !== "meta-serve") throw new Error(`unknown op ${req.op}`);
    resp = { id: req.id, ok: true, output: { k: "entity-meta", v: naiveMeta() } };
  } catch (e) {
    resp = { id: req.id, ok: false, error: String(e) };
  }
  process.stdout.write(JSON.stringify(resp) + "\n");
}
process.exit(0);
