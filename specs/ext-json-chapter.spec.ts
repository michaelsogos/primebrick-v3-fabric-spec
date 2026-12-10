/**
 * ext-json-chapter — END-USER contract for the first prose specification chapter.
 * End user: a developer/agent implementing or auditing an ext-json codec in any
 * language from spec/ext-json.md, without reverse-engineering the TypeScript
 * reference implementation.
 *
 * Persistent spec — written RED before the chapter exists (docs/ai/workflow.md).
 */
import { describe, test, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const CHAPTER = "spec/ext-json.md";
const VECTORS = "golden/ext-json/vectors.json";

const read = (p: string) => readFileSync(p, "utf8");
const chapter = existsSync(CHAPTER) ? read(CHAPTER) : "";

describe("spec/ext-json.md exists as a versioned RFC2119 contract", () => {
  test("chapter exists, declares specification version 0.2.0, and interprets RFC2119 keywords", () => {
    expect(existsSync(CHAPTER)).toBe(true);
    expect(chapter).toMatch(/^# Ext-JSON Wire Codec/m);
    expect(chapter).toMatch(/Specification version:\s*0\.2\.0/);
    expect(chapter).toMatch(/Status:\s*(Draft|Provisional)/);
    expect(chapter).toContain("RFC2119");
    expect(chapter).toMatch(/key words.*interpreted/i);
    for (const keyword of ["MUST", "MUST NOT", "SHOULD", "SHOULD NOT", "MAY"]) {
      expect(chapter).toContain(keyword);
    }
  });

  test("chapter has the normative sections an implementer needs", () => {
    for (const heading of [
      "## 1. Scope",
      "## 2. Terminology",
      "## 3. Wire Format",
      "## 4. Deserialization Contract",
      "## 5. Serialization Contract",
      "## 6. Strict Validation and Error Contract",
      "## 7. RFC7807 Problem-Details Exception",
      "## 8. Tagged Descriptor Codec",
      "## 9. Conformance Vectors",
      "## 10. Non-Goals",
    ]) {
      expect(chapter).toContain(heading);
    }
  });
});

describe("numeric and wire-format obligations are normative and end-user visible", () => {
  test("bigint-everywhere deserialization is prescribed, including exponent and decimal-point integer forms", () => {
    expect(chapter).toMatch(/every integer-valued JSON number token MUST be materialized as a bigint/i);
    expect(chapter).toMatch(/1e3/);
    expect(chapter).toMatch(/1\.0/);
    expect(chapter).toMatch(/integer-valued forms using exponent or decimal-point notation MUST become bigint/i);
    expect(chapter).toMatch(/non-integer numeric values MUST remain (floating-point )?numbers/i);
    expect(chapter).toMatch(/MUST NOT use object keys, field names, or caller preference/i);
    expect(chapter).toMatch(/bigint.*arbitrary-precision exact integer/i);
    expect(chapter).toMatch(/64-bit integer type alone is not sufficient|signed 64-bit integer type alone is not sufficient/i);
  });

  test("bigint serialization is bare-number, never string-wrapped", () => {
    expect(chapter).toMatch(/bigint values MUST serialize as bare JSON number tokens/i);
    expect(chapter).toMatch(/MUST NOT wrap bigint values in strings/i);
    expect(chapter).toMatch(/42n\s*→\s*"42"|42n\s*->\s*"42"/);
  });

  test("object key order is contractual in serialization and tagged descriptors", () => {
    expect(chapter).toMatch(/MUST preserve object key order/i);
    expect(chapter).toMatch(/insertion order is significant|key order is wire order/i);
  });
});

describe("strict validation, errors, and the RFC7807 exception are contractual", () => {
  test("strict rejection behavior is prescribed", () => {
    expect(chapter).toMatch(/MUST reject duplicate object keys at any depth/i);
    expect(chapter).toMatch(/MUST reject trailing commas/i);
    expect(chapter).toMatch(/MUST reject malformed input/i);
    expect(chapter).toMatch(/duplicate key.*position|position.*duplicate key/i);
  });

  test("error contract distinguishes the contractual ext-json marker from engine-specific prefixes", () => {
    expect(chapter).toContain("ext-json:");
    expect(chapter).toMatch(/marker `ext-json:`.*contractual|contractual.*marker `ext-json:`/i);
    expect(chapter).toMatch(/engine-specific prefixes? MUST NOT be contractual/i);
    expect(chapter).toMatch(/@<position>|@N|byte position|character position/);
  });

  test("RFC7807 status is a shape-scoped exception, never key-scoped", () => {
    expect(chapter).toMatch(/type.*title.*detail.*strings?/i);
    expect(chapter).toMatch(/status.*MUST remain a number/i);
    expect(chapter).toMatch(/outside that shape.*MUST.*bigint/i);
    expect(chapter).toMatch(/shape-scoped|shape, never the key|never key-scoped/i);
  });
});

describe("golden vector citations are authoritative, accurate, and non-duplicative", () => {
  test("chapter cites golden/ext-json/vectors.json plus representative vector ids for every contract family", () => {
    expect(chapter).toContain("golden/ext-json/vectors.json");
    for (const id of [
      "ser/bigint-over-safe",
      "ser/bigint-huge",
      "ser/key-order-preserved",
      "des/int-becomes-bigint",
      "des/e-notation-int-becomes-bigint",
      "des/decimal-point-int-becomes-bigint",
      "des/huge-int-exact",
      "des/rfc7807-status-stays-number",
      "des/status-elsewhere-stays-bigint",
      "neg/duplicate-key",
      "neg/trailing-comma-object",
      "neg/leading-zero",
      "neg/empty-input",
    ]) {
      expect(chapter).toContain(id);
    }
  });

  test("every vector id cited by the chapter exists in the golden corpus", () => {
    const vectors = JSON.parse(read(VECTORS)) as {
      ser: { id: string }[];
      des: { id: string }[];
      neg: { id: string }[];
    };
    const known = new Set([...vectors.ser, ...vectors.des, ...vectors.neg].map((v) => v.id));
    const cited = [...chapter.matchAll(/\b(?:ser|des|neg)\/[a-z0-9-]+\b/g)].map((m) => m[0]);
    expect(cited.length).toBeGreaterThanOrEqual(13);
    for (const id of cited) expect(known.has(id), `unknown vector id cited: ${id}`).toBe(true);
  });

  test("chapter cites vectors instead of duplicating the machine-readable corpus", () => {
    expect(chapter).not.toContain('"ser": [');
    expect(chapter).not.toContain('"des": [');
    expect(chapter).not.toContain('"neg": [');
    expect(chapter.length).toBeLessThan(read(VECTORS).length * 2);
  });
});

describe("tagged descriptors and conformance relationship are part of the public contract", () => {
  test("chapter defines the closed tagged descriptor codec", () => {
    expect(chapter).toContain("Tagged Descriptor");
    for (const kind of ["bigint", "number", "string", "bool", "null", "array", "object"]) {
      expect(chapter).toMatch(new RegExp(`\{"k":"${kind}"`));
    }
    expect(chapter).toMatch(/decimal digit string/i);
    expect(chapter).toMatch(/object key order.*significant|insertion order.*significant/i);
  });

  test("chapter binds the prose contract to the harness without making testees judges", () => {
    expect(chapter).toContain("harness/testee-protocol.md");
    expect(chapter).toMatch(/testee.*MUST NOT decide.*expected|runner.*alone.*judg/i);
    expect(chapter).toMatch(/serialization cases.*byte-exact|byte-exact.*serialization/i);
    expect(chapter).toMatch(/deserialization cases.*structural|structural.*deserialization/i);
  });
});

describe("non-goals prevent known drift modes", () => {
  test("chapter explicitly rejects string bigint, key-scoped status, and engine-specific error-text contracts", () => {
    expect(chapter).toMatch(/string-wrapped bigint/i);
    expect(chapter).toMatch(/key-scoped/i);
    expect(chapter).toMatch(/engine-specific/i);
    expect(chapter).toMatch(/plain JSON\.parse|JSON\.parse/i);
  });
});
