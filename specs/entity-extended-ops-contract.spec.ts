/**
 * entity-extended-ops-contract — the END-USER specification of the entity
 * extended operations surface (W16b). What a real HTTP client observes when
 * a microservice serves bulk operations, duplicate, audit and check-exists
 * through the entity router: bulk item/version validation, the uniform-set
 * allowlist, audit paging defaults, capability-derived route registration
 * and the fail-closed unique-probe contract.
 *
 * This spec is the contract — the implementation is the proof. RED until
 * the golden exists, the reference oracle passes and the python port is
 * measured; never weaken an assertion to make it pass.
 */
import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const GOLDEN = "golden/entity-extended-ops/vectors.json";
const REPORT_TS = "harness/out/compliance/entity-extended-ops.json";
const REPORT_PY = "harness/out/compliance/entity-extended-ops.py.json";
const MATRIX = "compliance/matrix.md";

function goldenCases(): { id: string }[] {
  if (!existsSync(GOLDEN)) return [];
  return (JSON.parse(readFileSync(GOLDEN, "utf8")).cases ?? []) as { id: string }[];
}

function reportTotals(path: string): { pass: number; fail: number } | null {
  if (!existsSync(path)) return null;
  const report = JSON.parse(readFileSync(path, "utf8"));
  const cases = report.cases ?? [];
  const pass = cases.filter((c: { verdict?: string }) => c.verdict === "pass").length;
  return { pass, fail: cases.length - pass };
}

describe("entity-extended-ops contract — end-user behavior", () => {
  it("the golden contract exists and carries the extended-ops cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = goldenCases().map((c) => c.id);
    for (const required of [
      "happy/bulk-delete-echo",
      "happy/bulk-update-merged-set-echo",
      "happy/duplicate-echo",
      "happy/audit-paged-echo",
      "happy/check-exists-available",
      "denial/bulk-items-empty",
      "denial/bulk-update-non-allowlisted-column",
      "denial/check-exists-member-op-not-equality",
    ]) {
      expect(ids).toContain(required);
    }
  });

  it("the reference (TypeScript) oracle passes every case end-to-end", () => {
    const totals = reportTotals(REPORT_TS);
    expect(totals).not.toBeNull();
    expect(totals!.fail).toBe(0);
    expect(totals!.pass).toBe(goldenCases().length);
  });

  it("bulk validation denials carry the exact end-user 400 detail", () => {
    if (!existsSync(GOLDEN)) throw new Error("golden missing");
    const cases = goldenCases() as { id: string; outcome?: { responses?: { status: number; body?: { detail?: string } }[] } }[];
    const empty = cases.find((c) => c.id === "denial/bulk-items-empty");
    const response = empty?.outcome?.responses?.[0];
    expect(response?.status).toBe(400);
    expect(response?.body?.detail).toBe("Body must be { items: [{ uuid, version }] } — 1..100 items");
  });

  it("check-exists denial is fail-closed with the exact-match contract detail", () => {
    if (!existsSync(GOLDEN)) throw new Error("golden missing");
    const cases = goldenCases() as { id: string; outcome?: { responses?: { status: number; body?: { detail?: string } }[] } }[];
    const badOp = cases.find((c) => c.id === "denial/check-exists-member-op-not-equality");
    expect(badOp?.outcome?.responses?.[0]?.status).toBe(400);
    expect(badOp?.outcome?.responses?.[0]?.body?.detail).toContain("exact-match only");
  });

  it("the python implementation is measured against the same golden", () => {
    const totals = reportTotals(REPORT_PY);
    expect(totals).not.toBeNull();
    expect(totals!.fail).toBe(0);
    expect(totals!.pass).toBe(goldenCases().length);
  });

  it("the compliance matrix carries entity-extended-ops green in both languages", () => {
    expect(existsSync(MATRIX)).toBe(true);
    const matrix = readFileSync(MATRIX, "utf8");
    const row = matrix.split(String.fromCharCode(10)).find((l) => l.startsWith("| entity-extended-ops"));
    expect(row, "matrix row for entity-extended-ops missing").toBeTruthy();
    const cells = row!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("+");
    expect(cells[3]).toBe("+");
  });
});
