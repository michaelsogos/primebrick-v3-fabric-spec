/**
 * harness/run.ts — the central conformance runner (M1.4).
 * Usage: bun harness/run.ts <vectors.json> <testee-file> <report-out.json>
 *
 * Loads golden vectors, drives the testee subprocess over the stdio batch
 * protocol (harness/testee-protocol.md), compares outcomes per the frozen
 * comparison semantics, writes the verdict report, exit 0 iff zero failures.
 *
 * Comparison semantics (plan §16.4):
 *   ser — wire string byte-exact
 *   des — deep equality, object key ORDER-sensitive (wire order is contract)
 *   neg — error substring match from the "ext-json:" marker onward
 *         (the engine-specific exception-class prefix is NOT contractual);
 *         prefixes without the marker degrade to throws-only, annotated.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const [vectorsPath, testeeFile, outPath] = process.argv.slice(2);
if (!vectorsPath || !testeeFile || !outPath) {
  console.error("usage: bun harness/run.ts <vectors.json> <testee-file> <report-out.json>");
  process.exit(2);
}

type Desc = Record<string, unknown> & { k: string; v: unknown };
interface Golden {
  surface: string;
  ser: { id: string; input: Desc; wire: string }[];
  des: { id: string; wire: string; expect: Desc }[];
  neg: { id: string; wire: string; error_prefix: string }[];
}
const golden = JSON.parse(readFileSync(vectorsPath, "utf8")) as Golden;

// ── deep equality, order-sensitive on object keys ─────────────────────────
function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => deepEqual((a as never)[k], (b as never)[k]));
}

// ── drive the testee ──────────────────────────────────────────────────────
interface Response { id: string; ok: boolean; output?: never; error?: string }

async function drive(requests: { id: string; op: string; input: unknown }[]): Promise<Map<string, Response>> {
  const proc = spawn("bun", [testeeFile], { stdio: ["pipe", "pipe", "inherit"] });
  const responses = new Map<string, Response>();
  let buffer = "";
  proc.stdout!.setEncoding("utf8");
  proc.stdout!.on("data", (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      const resp = JSON.parse(line) as Response;
      responses.set(resp.id, resp);
    }
  });
  for (const req of requests) proc.stdin!.write(JSON.stringify(req) + "\n");
  proc.stdin!.end();
  await new Promise<void>((resolve) => proc.on("close", () => resolve()));
  return responses;
}

// ── compare ───────────────────────────────────────────────────────────────
interface Verdict { id: string; verdict: "pass" | "fail"; detail?: string }
const cases: Verdict[] = [];

function markerOf(errorPrefix: string): string | null {
  const idx = errorPrefix.indexOf("ext-json:");
  return idx >= 0 ? errorPrefix.slice(idx) : null;
}

// ── fabric-crypto surface driver (additive — ext-json path below unchanged) ──
if (golden.surface === "fabric-crypto") {
  interface CryptoGolden {
    key_derivation: { id: string; partA: string; partB: string; generation: number; key_hex: string }[];
    seal_fixed_iv: { id: string; key_hex: string; iv_hex: string; generation: number; plaintext: string; wire: string }[];
    neg: { id: string; wire: string; keys: Record<string, string>; error: string }[];
  }
  const cg = golden as unknown as CryptoGolden;
  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of cg.key_derivation)
    requests.push({ id: c.id, op: "derive", input: { partA: c.partA, partB: c.partB, generation: c.generation } });
  for (const c of cg.seal_fixed_iv) {
    requests.push({ id: c.id, op: "seal", input: { key_hex: c.key_hex, iv_hex: c.iv_hex, generation: c.generation, plaintext: c.plaintext } });
    requests.push({ id: "open/" + c.id.replace("/", "-"), op: "open", input: { wire: c.wire, keys: { [String(c.generation)]: c.key_hex } } });
  }
  for (const c of cg.neg)
    requests.push({ id: c.id, op: "open", input: { wire: c.wire, keys: c.keys } });

  const responses = await drive(requests);
  const outOf = (id: string) => responses.get(id);

  for (const c of cg.key_derivation) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on derive: ${r.error}` }); continue; }
    const hex = (r.output as unknown as { v: string }).v;
    if (hex === c.key_hex) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `key mismatch — expected ${c.key_hex} got ${hex}` });
  }
  for (const c of cg.seal_fixed_iv) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on seal: ${r.error}` }); continue; }
    const wire = (r.output as unknown as { v: string }).v;
    if (wire === c.wire) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `wire mismatch — expected ${JSON.stringify(c.wire).slice(0, 120)} got ${JSON.stringify(wire).slice(0, 120)}` });
    // round-trip: open the same wire with its own key, expect the exact plaintext back
    const oid = "open/" + c.id.replace("/", "-");
    const or = outOf(oid);
    if (!or) { cases.push({ id: oid, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!or.ok) { cases.push({ id: oid, verdict: "fail", detail: `testee errored on open: ${or.error}` }); continue; }
    const pt = (or.output as unknown as { v: string }).v;
    if (pt === c.plaintext) cases.push({ id: oid, verdict: "pass" });
    else cases.push({ id: oid, verdict: "fail", detail: `plaintext mismatch — expected ${JSON.stringify(c.plaintext).slice(0, 120)} got ${JSON.stringify(pt).slice(0, 120)}` });
  }
  for (const c of cg.neg) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: "expected rejection but open SUCCEEDED — integrity validation absent" }); continue; }
    if ((r.error ?? "").includes(c.error)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error code mismatch — expected ${c.error} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── sql-generation surface driver (additive — ext-json path below unchanged) ──
if (golden.surface === "sql-generation") {
  interface SqlStep { sql: string; params: unknown[] }
  interface SqlGolden {
    cases: { id: string; op: string; entity: string; input: unknown; transcript: SqlStep[] }[];
  }
  const sg = golden as unknown as SqlGolden;
  // the surface mask rule (spec/golden-format.md §6.5) lives runner-side:
  // the testee reports raw SQL and never normalizes — it never judges.
  const maskSql = (sql: string) =>
    sql.replace(/tmp_(add|update|delete|old)_([a-z0-9_]+?)_[0-9a-f]{16}\b/g, "tmp_$1_$2_XXXXXXXXXXXXXXXX");

  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of sg.cases)
    requests.push({ id: c.id, op: "sql-generate", input: { entity: c.entity, operation: c.op, args: c.input } });

  const responses = await drive(requests);

  const firstDiff = (a: string, b: string): number => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
    return a.length === b.length ? -1 : n;
  };

  for (const c of sg.cases) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on sql-generate: ${r.error}` }); continue; }
    const out = r.output as unknown as { k: string; v: SqlStep[] };
    if (!out || out.k !== "sql-transcript" || !Array.isArray(out.v)) {
      cases.push({ id: c.id, verdict: "fail", detail: "output is not a sql-transcript" });
      continue;
    }
    const got = out.v;
    const want = c.transcript;
    if (got.length !== want.length) {
      cases.push({ id: c.id, verdict: "fail", detail: `step count mismatch — expected ${want.length} steps got ${got.length}` });
      continue;
    }
    let failed = false;
    for (let i = 0; i < want.length; i++) {
      const gotSql = maskSql(String(got[i]?.sql ?? ""));
      if (gotSql !== want[i].sql) {
        const at = firstDiff(gotSql, want[i].sql);
        cases.push({
          id: c.id, verdict: "fail",
          detail: `step ${i + 1} sql mismatch at char ${at} — expected …${JSON.stringify(want[i].sql.slice(Math.max(0, at - 40), at + 60))} got …${JSON.stringify(gotSql.slice(Math.max(0, at - 40), at + 60))}`,
        });
        failed = true;
        break;
      }
      if (!deepEqual(got[i]?.params ?? null, want[i].params)) {
        cases.push({
          id: c.id, verdict: "fail",
          detail: `step ${i + 1} params mismatch — expected ${JSON.stringify(want[i].params).slice(0, 160)} got ${JSON.stringify(got[i]?.params).slice(0, 160)}`,
        });
        failed = true;
        break;
      }
    }
    if (!failed) cases.push({ id: c.id, verdict: "pass" });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

const requests: { id: string; op: string; input: unknown }[] = [];
for (const c of golden.ser) requests.push({ id: c.id, op: "ser", input: c.input });
for (const c of golden.des) requests.push({ id: c.id, op: "des", input: { k: "wire", v: c.wire } });
for (const c of golden.neg) requests.push({ id: c.id, op: "des", input: { k: "wire", v: c.wire } });

const responses = await drive(requests);

for (const c of golden.ser) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on serialize: ${r.error}` }); continue; }
  const wire = (r.output as unknown as { v: string }).v;
  if (wire === c.wire) cases.push({ id: c.id, verdict: "pass" });
  else cases.push({ id: c.id, verdict: "fail", detail: `wire mismatch — expected ${JSON.stringify(c.wire)} got ${JSON.stringify(wire)}` });
}

for (const c of golden.des) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on parse: ${r.error}` }); continue; }
  if (deepEqual(r.output, c.expect)) cases.push({ id: c.id, verdict: "pass" });
  else cases.push({ id: c.id, verdict: "fail", detail: `descriptor mismatch — expected ${JSON.stringify(c.expect).slice(0, 200)} got ${JSON.stringify(r.output).slice(0, 200)}` });
}

for (const c of golden.neg) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `expected rejection but parse SUCCEEDED — strict validation absent` }); continue; }
  const marker = markerOf(c.error_prefix);
  if (marker === null) {
    cases.push({ id: c.id, verdict: "pass", detail: "throws-only (error prefix carries no ext-json: marker — engine text not contractual)" });
  } else if ((r.error ?? "").includes(marker)) {
    cases.push({ id: c.id, verdict: "pass" });
  } else {
    cases.push({ id: c.id, verdict: "fail", detail: `error text mismatch — expected marker ${JSON.stringify(marker)} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }
}

// ── verdict report ────────────────────────────────────────────────────────
const pass = cases.filter((c) => c.verdict === "pass").length;
const fail = cases.filter((c) => c.verdict === "fail").length;
const report = {
  harness: "primebrick-fabric conformance harness v0",
  surface: golden.surface,
  testee: testeeFile,
  started_at: new Date().toISOString(),
  totals: { pass, fail },
  cases,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");

console.log(`surface=${golden.surface} testee=${testeeFile}`);
console.log(`PASS ${pass}  FAIL ${fail}  total ${cases.length}`);
for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
console.log(`report: ${outPath}`);
process.exit(fail === 0 ? 0 : 1);
