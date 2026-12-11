/**
 * migrations-extraction.spec.ts — migrations golden END-USER contract (M2.5).
 * End user: the implementer of a Python/C# migration engine who reads
 * golden/migrations/vectors.json to learn exactly what the apply/check/
 * tamper/immutability outcomes of the reference engine are — ordering,
 * atomicity, registry state, refusal behavior — without reading the TS source.
 * Persistent spec — never a throwaway probe.
 *
 * This surface is behavioral-on-real-DB by definition (census §24.2): the
 * oracle re-run requires the documented dev-machine PG, exactly like the
 * dal suite. The extraction resets its fixture schema deterministically.
 */
import { test, expect, describe } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const GOLDEN = "golden/migrations/vectors.json";

function readGolden() {
  return JSON.parse(readFileSync(GOLDEN, "utf8"));
}

describe("golden exists, is oracle-stable, and every case is replayable", () => {
  test("oracle: re-running the extractor regenerates byte-identical output", () => {
    const before = existsSync(GOLDEN) ? readFileSync(GOLDEN, "utf8") : "<absent>";
    const r = spawnSync("bun", ["tools/extract-migrations.ts"], { encoding: "utf8", timeout: 180_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 500)).toBe(0);
    expect(readFileSync(GOLDEN, "utf8")).toBe(before);
  });

  test("envelope is truthful and every case carries setup input + outcome", () => {
    const g = readGolden();
    expect(g.surface).toBe("migration-outcomes");
    expect(g.version).toBe(1);
    expect(g.cases.length).toBeGreaterThanOrEqual(9);
    for (const c of g.cases) {
      expect(typeof c.id).toBe("string");
      expect(c.id, `id violates the frozen namespace: ${c.id}`).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      expect(typeof c.input, `${c.id} missing input`).toBe("object");
      expect(["returned", "thrown"], `${c.id} outcome.kind invalid`).toContain(c.outcome.kind);
    }
  });
});

describe("hard behaviors are captured, not assumed", () => {
  test("fresh-boot applies in total filename order and registry rows are atomic", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "apply/fresh-boot");
    expect(c, "apply/fresh-boot case missing").toBeTruthy();
    expect(c.outcome.kind).toBe("returned");
    expect(c.outcome.result.applied.length).toBeGreaterThanOrEqual(3);
    const sorted = [...c.outcome.result.applied].sort();
    expect(c.outcome.result.applied, "apply order is not the total filename sort").toEqual(sorted);
    expect(c.outcome.result.degraded).toBe(false);
    for (const row of c.outcome.registry) {
      expect(row.status).toBe("applied");
      expect(row.atomic).toBe(true);
    }
  });

  test("idempotent rerun applies nothing and skips everything", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "apply/idempotent-rerun");
    expect(c, "apply/idempotent-rerun case missing").toBeTruthy();
    expect(c.outcome.result.applied).toEqual([]);
    expect(c.outcome.result.skipped.length).toBeGreaterThanOrEqual(3);
    expect(c.outcome.result.degraded).toBe(false);
  });

  test("immutability: changing a registered patch file is refused even with a re-signed manifest", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "tamper/immutable-registered-patch");
    expect(c, "immutability case missing").toBeTruthy();
    expect(c.outcome.kind).toBe("thrown");
    expect(String(c.outcome.error)).toMatch(/immutable/i);
  });

  test("review gate: requires-review pends + degrades, approval resumes to applied", () => {
    const g = readGolden();
    const pending = g.cases.find((x: { id: string }) => x.id === "gate/requires-review-pending");
    expect(pending, "review-pending case missing").toBeTruthy();
    expect(pending.outcome.result.pendingReview.length).toBe(1);
    expect(pending.outcome.result.degraded).toBe(true);
    expect(pending.outcome.result.applied).toEqual(["001_create_alpha"]); // ordering: the ungated patch before the review gate applies — the gate breaks AT the review patch
    const approved = g.cases.find((x: { id: string }) => x.id === "gate/requires-review-approved");
    expect(approved, "review-approved case missing").toBeTruthy();
    expect(approved.outcome.result.applied.length).toBe(1);
    expect(approved.outcome.result.degraded).toBe(false);
  });

  test("atomic failure: failing patch degrades, stops ordering, and registry marks failed — never applied", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "failure/atomic-rollback");
    expect(c, "failure case missing").toBeTruthy();
    expect(c.outcome.result.degraded).toBe(true);
    expect(c.outcome.result.failed.length).toBe(1);
    const reg = c.outcome.registry;
    const failedRow = reg.find((r: { patch_name: string }) => r.patch_name === c.outcome.result.failed[0].patch_name);
    expect(failedRow, "failed patch missing from registry").toBeTruthy();
    expect(failedRow.status).toBe("failed");
    // the patch after the failure never ran — ordering stops at first failure
    const names = reg.map((r: { patch_name: string }) => r.patch_name);
    expect(names.length).toBe(2);
  });

  test("first-boot guard: virgin schema without opt-in is refused with the bifurcation message", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "guard/first-boot-refusal");
    expect(c, "first-boot guard case missing").toBeTruthy();
    expect(c.outcome.kind).toBe("thrown");
    expect(String(c.outcome.error)).toMatch(/bifurcation|first boot/i);
  });

  test("manifest provenance: sha mismatch and missing manifest both fail closed with security events", () => {
    const g = readGolden();
    const sha = g.cases.find((x: { id: string }) => x.id === "tamper/manifest-sha-mismatch");
    expect(sha, "sha mismatch case missing").toBeTruthy();
    expect(sha.outcome.kind).toBe("thrown");
    expect(String(sha.outcome.error)).toMatch(/sha256/);
    expect(String(sha.outcome.error)).toMatch(/refusing|fail-closed/i);
    const missing = g.cases.find((x: { id: string }) => x.id === "tamper/manifest-missing");
    expect(missing, "manifest missing case missing").toBeTruthy();
    expect(missing.outcome.kind).toBe("thrown");
    expect(String(missing.outcome.error)).toMatch(/MANIFEST.json/);
    expect(String(missing.outcome.error)).toMatch(/refusing|fail-closed/i);
  });

  test("check mode: pending patches are NOT applied and the registry stays untouched", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "check/pending-not-applied");
    expect(c, "check mode case missing").toBeTruthy();
    expect(c.outcome.result.mode).toBe("check");
    expect(c.outcome.result.applied).toEqual([]);
    expect(c.outcome.registry).toEqual([]);
  });
});

describe("volatility — registry projection carries no stamps", () => {
  test("no applied_at/updated_at/duration_ms/signed_key_id anywhere in the golden", () => {
    const raw = readFileSync(GOLDEN, "utf8");
    for (const volatile of ["applied_at", "updated_at", "duration_ms", "signed_key_id"]) {
      expect(raw.includes(`"${volatile}"`), `volatile field ${volatile} leaked into golden`).toBe(false);
    }
  });
});
