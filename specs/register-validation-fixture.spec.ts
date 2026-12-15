/** register-validation-fixture — the fixture BE must reject malformed
 * service.register payloads with the exact shape the real BE uses
 * (service-lifecycle-subscriber.ts:55-60). D13 hardening: in TypeScript the
 * compiler enforces required registration fields, so a lax fixture never
 * mattered there; python has no compile gate — this fixture IS the only gate.
 * If this spec fails, the conformance surface can pass with payloads the
 * production BE would reject — the exact hole that let part_of ship missing
 * through 29 green surfaces (P1 finding, ledger §13.59).
 */
import { describe, expect, test } from "bun:test";
import { validateRegisterPayload } from "../tools/boot-orchestration-fixture.js";

const VALID = {
  code: "bootfixture",
  base_url: "http://127.0.0.1:39881",
  part_of: "system",
  endpoints: { health: "/health" },
};

describe("fixture register validation mirrors the production BE", () => {
  test("valid payload passes with no error", () => {
    expect(validateRegisterPayload(VALID)).toBeNull();
  });

  test("missing part_of is rejected with the exact production reason list", () => {
    const { part_of, ...rest } = VALID;
    const err = validateRegisterPayload(rest);
    expect(err).not.toBeNull();
    expect(err).toContain("part_of");
    expect(err).not.toContain("base_url,");
  });

  test("missing base_url is rejected", () => {
    const { base_url, ...rest } = VALID;
    const err = validateRegisterPayload(rest);
    expect(err).toContain("base_url");
  });

  test("missing code is rejected", () => {
    const { code, ...rest } = VALID;
    const err = validateRegisterPayload(rest);
    expect(err).toContain("code");
  });

  test("empty-string fields are rejected exactly like missing ones (non-empty means non-empty)", () => {
    expect(validateRegisterPayload({ ...VALID, part_of: "" })).toContain("part_of");
    expect(validateRegisterPayload({ ...VALID, base_url: "" })).toContain("base_url");
    expect(validateRegisterPayload({ ...VALID, code: "" })).toContain("code");
  });

  test("multiple missing fields are all named — the operator never plays whack-a-mole", () => {
    const err = validateRegisterPayload({ endpoints: {} });
    expect(err).toContain("code");
    expect(err).toContain("base_url");
    expect(err).toContain("part_of");
  });

  test("non-object payloads are rejected, never crash", () => {
    expect(validateRegisterPayload(null)).not.toBeNull();
    expect(validateRegisterPayload(undefined)).not.toBeNull();
    expect(validateRegisterPayload("junk")).not.toBeNull();
  });
});
