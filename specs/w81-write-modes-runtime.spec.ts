/**
 * w81-write-modes-runtime.spec.ts — END-USER contract of the W8.1 wave
 * (plan arch-polyglot-python-microservices.md §13.112).
 *
 * The end user is every lane reading the tribunal scoreboard, the python
 * implementer, and — most directly — anyone trusting that a writeMode
 * declaration is enforced when the system RUNS, not just derived as metadata.
 * writeMode:"once" means the column freezes forever once it holds a value;
 * writeMode:"only" means the value is write-never-read — never echoed, never
 * projected on composed read paths, never valued in the audit trail. Until
 * this wave none of that was censused: the declarative plane proved the meta
 * derives, nothing proved the runtime enforces.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 13 runtime cases, extraction-generated;
 *  2. the frozen outcomes carry the probed behavioral facts — the exact
 *     freeze vocabulary, the echo exclusion, the audit empty-object funnel,
 *     the honest leaf escape;
 *  3. volatile content is positionally masked — extraction byte-stable;
 *  4. the ts reference is measured green on all 13;
 *  5. python is measured on the same census — the frontier is public;
 *  6. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/write-modes-runtime/vectors.json", "utf8"));
const W81_IDS = [
  "write-only/add-echo-excluded",
  "write-only/update-echo-excluded",
  "write-only/leaf-read-returns-by-design",
  "write-only/service-list-excluded",
  "write-only/service-get-excluded",
  "write-only/audit-fact-of-change-insert",
  "write-only/audit-fact-of-change-update",
  "write-once/frozen-after-create",
  "write-once/same-value-resend-refused",
  "write-once/null-out-refused",
  "write-once/first-set-from-null-allowed",
  "write-once/freeze-atomic-normal-untouched",
  "write-once/update-without-key-succeeds",
];

describe("W8.1 — write-modes-runtime is a permanent censused surface", () => {
  test("the golden corpus carries the 13 runtime cases — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/write-modes-runtime/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(13);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of W81_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen outcomes carry the probed facts — freeze vocabulary, echo exclusion, audit funnel, leaf escape", () => {
    const v = vectors();
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    const oc = (id: string) => (byId.get(id) as { outcome: Record<string, unknown> }).outcome;

    // the freeze refuses with the exact absolute vocabulary — probed verbatim
    const frozen = oc("write-once/frozen-after-create") as { kind: string; error: string };
    expect(frozen.kind).toBe("thrown");
    expect(frozen.error).toContain("write-once column");
    expect(frozen.error).toContain("the write-once lifecycle is absolute (no correction path)");

    // same-value resend is refused too — the freeze is absolute, never idempotent-friendly
    const resend = oc("write-once/same-value-resend-refused") as { kind: string };
    expect(resend.kind).toBe("thrown");

    // first set from null is allowed — frozen once SET, never frozen if never valued
    const firstSet = oc("write-once/first-set-from-null-allowed") as { kind: string; result: { codice: string } };
    expect(firstSet.kind).toBe("returned");
    expect(firstSet.result.codice).toBe("LATE-SET");

    // the write-only echo never carries the column — add and update both
    const addEcho = oc("write-only/add-echo-excluded") as { result: Record<string, unknown> };
    expect("secret_note" in addEcho.result).toBe(false);
    const updEcho = oc("write-only/update-echo-excluded") as { result: Record<string, unknown> };
    expect("secret_note" in updEcho.result).toBe(false);

    // the audit funnel: fact-of-change with EMPTY object — values never persisted
    const auditIns = oc("write-only/audit-fact-of-change-insert") as { tables: { write_mode_items_audit: { delta: Record<string, unknown> }[] } };
    const insRow = auditIns.tables.write_mode_items_audit.find((r) => "secret_note" in r.delta);
    expect(insRow, "audit insert delta must mention secret_note").toBeDefined();
    expect(insRow!.delta.secret_note).toEqual({});

    // the honest leaf escape: the raw repository read DOES return the column — by design
    const leaf = oc("write-only/leaf-read-returns-by-design") as { result: { secret_note: string } };
    expect(leaf.result.secret_note).toBe("leaf-visible-secret");

    // the composed service never projects it — list nor get
    const svcList = oc("write-only/service-list-excluded") as { result: { rows: Record<string, unknown>[] } };
    for (const row of svcList.result.rows) expect("secret_note" in row, "service list must never project write-only").toBe(false);
    const svcGet = oc("write-only/service-get-excluded") as { result: Record<string, unknown> };
    expect("secret_note" in svcGet.result).toBe(false);

    // the freeze is atomic: mixed update refused leaves even the normal column untouched
    const atomic = oc("write-once/freeze-atomic-normal-untouched") as { kind: string; tables: { write_mode_items: { name: string }[] } };
    expect(atomic.kind).toBe("thrown");
    expect(atomic.tables.write_mode_items[0]!.name).toBe("arranged-original");
  });

  test("volatile content is positionally masked — no raw uuid bytes in frozen outcomes", () => {
    const v = vectors();
    // the arranged-row uuid constant is fixture-fixed input, never volatile
    const text = JSON.stringify(v.cases).replaceAll("00000000-0000-7000-8000-0000000000aa", "<arranged>");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(text).toContain("<uuid-");
  });

  test("ts reference measured green on the full surface — 14/14", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/write-modes-runtime.json", "utf8"));
    expect(report.totals).toEqual({ pass: 13, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/write-modes-runtime.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(13);
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "write-modes-runtime");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(13);
    expect(row.totals).toEqual({ pass: 13, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W81_IDS) expect(names, `${id} must be public`).toContain(`write-modes-runtime/${id}`);
  });
});
