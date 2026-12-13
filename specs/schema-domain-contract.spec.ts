/**
 * End-user contract for the schema-domain + connection surface (W5 — the
 * last open stratum of WP2). The END-USER result: the compliance matrix
 * shows `schema-domain` measured conformant in BOTH languages — schema
 * resolution, domain guard error vocabulary, and live connection behavior
 * (search_path/statement_timeout/application_name on real PG).
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (p: string) => readFileSync(`${ROOT}/${p}`, "utf-8");

test("the golden extraction exists with resolution AND connection cases", () => {
  expect(existsSync(`${ROOT}/golden/schema-domain/vectors.json`)).toBe(true);
  const golden = JSON.parse(read("golden/schema-domain/vectors.json"));
  expect(golden.cases.length).toBeGreaterThanOrEqual(10);
  const ids = golden.cases.map((c: { id: string }) => c.id);
  expect(ids.some((i: string) => i.startsWith("resolve/"))).toBe(true);
  expect(ids.some((i: string) => i.startsWith("connection/"))).toBe(true);
});

test("the TS oracle report passes on every case", () => {
  const report = JSON.parse(read("harness/out/report-schema-domain-ts.json"));
  expect(report.totals.fail).toBe(0);
  const golden = JSON.parse(read("golden/schema-domain/vectors.json"));
  expect(report.totals.pass).toBe(golden.cases.length);
});

test("the python oracle report passes on every case — the native port is measured", () => {
  const report = JSON.parse(read("harness/out/report-schema-domain-py.json"));
  expect(report.totals.fail).toBe(0);
  const golden = JSON.parse(read("golden/schema-domain/vectors.json"));
  expect(report.totals.pass).toBe(golden.cases.length);
});

test("the compliance matrix shows schema-domain conformant in both languages", () => {
  const matrix = read("compliance/matrix.md");
  const row = matrix.split("\n").find((l) => l.startsWith("| schema-domain"));
  expect(row).toBeTruthy();
  expect(row!).toMatch(/\|\s*schema-domain\s*\|\s*\+\s*\|\s*\+\s*\|/);
});

test("the python dal carries the schema-domain module with verbatim error vocabulary", () => {
  const path = "../primebrick-v3-dal-py/src/primebrick_dal/schema_domain.py";
  expect(existsSync(`${ROOT}/${path}`)).toBe(true);
  const src = read(path);
  expect(src).toContain("SchemaDomainViolationError");
  expect(src).toContain("user_profiles");
  expect(src).toContain("outside the declared domain");
});
