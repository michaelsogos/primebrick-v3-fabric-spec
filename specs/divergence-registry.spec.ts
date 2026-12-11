/**
 * divergence-registry.spec.ts — divergence registry END-USER contract (M3.3).
 * End user: the implementer of a Python or C# port who reads these chapters
 * BEFORE writing a line — the documented divergences are choices, the
 * undocumented ones are bugs (P10). Persistent spec.
 *
 * Unlike the matrix and the test registry, these chapters are authored
 * prose — honest hand-written analysis. The contract here is structural:
 * every mandated chapter exists, carries the required sections, cites its
 * evidence, and covers the divergence points the language plans ordered
 * pre-port.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const DIR = "registry/divergence";

const CHAPTERS: Record<string, { must: (string | RegExp)[] }> = {
  "integers-and-bigint.md": {
    must: [/bigint/i, /arbitrary.?precision/i, /bare JSON number|bare number/i, "ext-json", /MUST/],
  },
  "object-key-order.md": {
    must: [/key order/i, /insertion order/i, /Python/, /C#|csharp|CSharp/i, /Dictionary/, /MUST/],
  },
  "decimal-and-scale.md": {
    must: [/scale/i, /12\.3400/, /Decimal/, /128-bit|128 bit/i, /N\.Nd|"N\.Nd"/, /MUST/],
  },
  "crypto-primitives.md": {
    must: [/ed25519/i, /AES/i, /envelope/i, /MUST/],
  },
  "pg-driver-error-text.md": {
    must: [/error text|error message/i, /pinned/i, /18/, /driver/i, /MUST/],
  },
  "timestamp-and-timezone.md": {
    must: [/timestamptz|timestamp/i, /UTC/i, /instant/i, /MUST/],
  },
  "recording-client-contract.md": {
    must: [/recording/i, /RETURNING/, /_total_records/, /never judge|never judges/i, /MUST/],
  },
  "python-runtime-behavior.md": {
    must: [/contextvars/i, /tx-scoping|transaction scoping/i, /cache/i, /validation/i, /MUST/],
  },
  "why-not-industry-default.md": {
    must: [/bare number/i, /industry/i, /AsyncAPI/i, /rationale|why/i],
  },
};

describe("chapter coverage — every mandated divergence point has its chapter", () => {
  for (const file of Object.keys(CHAPTERS)) {
    test(`${file} exists`, () => {
      expect(existsSync(`${DIR}/${file}`), `missing chapter ${file}`).toBe(true);
    });
  }
});

describe("chapter substance — content markers, evidence, no placeholders", () => {
  for (const [file, { must }] of Object.entries(CHAPTERS)) {
    test(`${file} carries its mandated content`, () => {
      if (!existsSync(`${DIR}/${file}`)) return;
      const text = readFileSync(`${DIR}/${file}`, "utf8");
      for (const m of must) {
        expect(text, `${file} missing required content: ${m}`).toMatch(m instanceof RegExp ? m : new RegExp(m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
      }
      // no placeholder honesty — a chapter that says TODO is a bug, not a choice
      expect(text).not.toMatch(/TODO|TBD|FIXME|to be written/i);
      // every chapter instructs the port — analysis without obligation is prose, not contract
      expect(text.length).toBeGreaterThan(1500);
    });
  }
});

describe("cross-references — chapters cite the contract they analyze", () => {
  test("chapters reference spec chapters or golden cases as evidence", () => {
    let cited = 0;
    for (const file of Object.keys(CHAPTERS)) {
      if (!existsSync(`${DIR}/${file}`)) continue;
      const text = readFileSync(`${DIR}/${file}`, "utf8");
      if (/spec\/(ext-json|golden-format)\.md|golden\/|`(ser|des|neg|derive|seal|driver|hydrate|param|wire)\/[a-z-]+`/.test(text)) cited++;
    }
    // at least the data-behavior chapters cite their evidence — crypto/runtime
    // chapters may cite protocol sections instead
    expect(cited).toBeGreaterThanOrEqual(5);
  });
});

describe("the language-plan mandates — pre-port corrections are present", () => {
  test("the C#-ordered corrections are documented: bigint bare-number and Decimal N.Nd", () => {
    const int = readFileSync(`${DIR}/integers-and-bigint.md`, "utf8");
    expect(int).toMatch(/bare JSON number|bare number/i);
    const dec = readFileSync(`${DIR}/decimal-and-scale.md`, "utf8");
    expect(dec).toMatch(/N\.Nd/);
  });

  test("the python-ordered points are documented: contextvars and tx-scoping", () => {
    const py = readFileSync(`${DIR}/python-runtime-behavior.md`, "utf8");
    expect(py).toMatch(/contextvars/i);
    expect(py).toMatch(/tx-scoping|transaction scoping/i);
  });
});
