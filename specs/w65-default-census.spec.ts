/**
 * w65-default-census.spec.ts — END-USER contract of the W6.5 wave
 * (plan arch-polyglot-python-microservices.md §13.106).
 *
 * The end user is every lane reading the tribunal scoreboard and the python
 * implementer converging the declaration plane. This wave does two things
 * together, in one contract movement:
 *
 *  A. FIXTURE FIDELITY CORRECTION — since W6.0 the fixture materialized
 *     uuid keys through @Key() (which ignores pgType by contract) and
 *     audit facets with lowercase strings (never the enum values real
 *     entities declare). Every censused entity carried int8 identity keys
 *     and never derived the audit/uuid automatic defaults. The correction
 *     is contract: uuid keys are now real uuid with uuidv7(), audit
 *     columns carry the enum auditableType and their automatic defaults.
 *  B. DEFAULT FAMILY CENSUS — the last uncensused declarative family:
 *     raw defaultSql, the closed enum defaults, the audit auto-derivations,
 *     explicit-over-automatic precedence, and the mutual-exclusion refusal.
 *
 * End-user truth encoded here:
 *  1. the golden corpus carries 66 cases — 25 positive + 41 negative;
 *  2. fidelity: positive uuid keys are real uuid with the uuidv7 default;
 *  3. fidelity: audit columns carry enum auditableType + auto-defaults;
 *  4. the ts reference is measured green on all 66;
 *  5. python is measured on the same census — frontier public;
 *  6. the public scoreboard row shows the full census per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/entity-meta-derivation/vectors.json", "utf8"));
const W65_POSITIVE_IDS = [
  "default/raw-sql-expression", "default/enum-v4-on-uuid-key", "default/auditable-autoderive",
  "default/explicit-overrides-auditable", "default/auto-uuidv7-key",
];
const W65_NEGATIVE_IDS = ["default/mutually-exclusive"];

describe("W6.5 — default family censused, fixture fidelity corrected", () => {
  test("the golden corpus carries 66 cases — every W6.5 scenario present with its shape", () => {
    const v = vectors();
    expect(v.cases.length).toBe(66);
    const byId = new Map(v.cases.map((c: { id: string }) => [c.id, c]));
    for (const id of W65_POSITIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(c!.outcome.thrown, `${id} must be a positive derivation`).toBeUndefined();
    }
    for (const id of W65_NEGATIVE_IDS) {
      const c = byId.get(id) as { outcome: { thrown?: string } } | undefined;
      expect(c, `scenario ${id} missing from the census`).toBeDefined();
      expect(typeof c!.outcome?.thrown, `${id} outcome must be a thrown-shape refusal`).toBe("string");
    }
    const positives = v.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    expect(positives.length).toBe(25);
  });

  test("fidelity — every positive uuid key is a real uuid with the auto uuidv7 default", () => {
    const v = vectors();
    const positives = v.cases.filter((c: { outcome: { thrown?: string } }) => !c.outcome.thrown);
    for (const c of positives) {
      const key = Object.values(c.outcome.columns as Record<string, { isKey: boolean }>).find((col) => col.isKey) as
        { sqlName: string; inferredPgType: string; defaultSql?: string; usePostgresIdentity: boolean } | undefined;
      expect(key, `${c.id} must carry a key column`).toBeDefined();
      expect(key!.inferredPgType, `${c.id}: uuid-declared key must BE uuid — never int8 (pre-W6.5 fixture defect)`).toBe("uuid");
      expect(key!.usePostgresIdentity, `${c.id}: a uuid key never rides an identity clause`).toBe(false);
      expect(key!.defaultSql, `${c.id}: uuid key carries the auto-derived uuidv7 (or an explicit override)`).toBeDefined();
    }
  });

  test("fidelity — audit columns carry enum auditableType and the automatic defaults", () => {
    const v = vectors();
    const audit = v.cases.find((c: { id: string }) => c.id === "audit-autoderive/auditable-fields");
    expect(audit.outcome.columns["created_at"].auditableType).toBe("CREATED_AT");
    expect(audit.outcome.columns["created_at"].defaultSql).toBe("clock_timestamp()");
    expect(audit.outcome.columns["updated_at"].defaultSql).toBe("clock_timestamp()");
    // and the dedicated family scenario carries the full set
    const full = v.cases.find((c: { id: string }) => c.id === "default/auditable-autoderive");
    expect(full.outcome.columns["created_by"].defaultSql).toBe("'system'");
    expect(full.outcome.columns["version"].defaultSql).toBe("1");
  });

  test("the default family facts — verbatim raw, enum resolution, explicit-over-automatic precedence", () => {
    const v = vectors();
    const raw = v.cases.find((c: { id: string }) => c.id === "default/raw-sql-expression");
    expect(raw.outcome.columns["status"].defaultSql).toBe("'draft'");
    expect(raw.outcome.columns["created_on"].defaultSql).toBe("now()");
    const v4 = v.cases.find((c: { id: string }) => c.id === "default/enum-v4-on-uuid-key");
    expect(v4.outcome.columns["uuid"].defaultSql).toBe("gen_random_uuid()");
    const over = v.cases.find((c: { id: string }) => c.id === "default/explicit-overrides-auditable");
    expect(over.outcome.columns["created_at"].defaultSql).toBe("now()");
  });

  test("ts reference measured green on the full census — 66/66", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.json", "utf8"));
    expect(report.totals).toEqual({ pass: 66, fail: 0 });
  });

  test("python measured green on the same census — the wave landed (W-DERIV.1 evolution)", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/entity-meta-derivation.py.json", "utf8"));
    // EVOLUTION (W-DERIV.1): the assertion was `fail >= 41` — the designed-red
    // condemnation. The python derivation machine is byte-conformant on the
    // full census; this is now the permanent regression witness.
    expect(report.totals.pass + report.totals.fail).toBe(66);
    expect(report.totals).toEqual({ pass: 66, fail: 0 });
  });

  test("the public scoreboard shows the complete census — 66 cases in the matrix row", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "entity-meta-derivation");
    expect(row.cases.length).toBe(66);
    expect(row.totals).toEqual({ pass: 66, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of [...W65_POSITIVE_IDS, ...W65_NEGATIVE_IDS]) {
      expect(names, `${id} must be public`).toContain(`entity-meta-derivation/${id}`);
    }
  });
});
