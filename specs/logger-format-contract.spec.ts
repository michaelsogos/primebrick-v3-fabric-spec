/** logger-format contract — END-USER specification (W20a). The boot log of
 * any primebrick service — typescript or python — is the same observable
 * object: fixed-width columns, exact ANSI colors, exact padding, exact
 * inspect-compatible multiline meta. A developer reading a python boot log
 * reads the SAME artifact they know from the TS fleet. Measured byte-exact
 * against extraction golden; never the mechanism, always the bytes. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
const GOLDEN = "golden/logger-format/vectors.json";
function load(p: string) {
  return JSON.parse(readFileSync(p, "utf8"));
}
const ESC = String.fromCharCode(27);
describe("logger format — byte-exact boot-log contract", () => {
  test("golden carries the fifteen contractual cases", () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const ids = load(GOLDEN).cases.map((c: { id: string }) => c.id);
    for (const id of [
      "levels/debug-plain", "levels/info-plain", "levels/done-plain", "levels/warn-plain", "levels/error-plain",
      "tags/info-single-tag", "tags/warn-multi-tag",
      "meta/info-simple", "meta/error-nested", "meta/error-stack", "meta/warn-empty-object",
      "color-off/info-plain", "color-off/meta-nested",
      "floor/info-with-meta", "floor/warn-no-meta",
    ])
      expect(ids).toContain(id);
  });
  for (const [lang, path] of [
    ["typescript", "harness/out/compliance/logger-format.json"],
    ["python", "harness/out/compliance/logger-format.py.json"],
  ] as const) {
    test(`${lang} oracle measured green`, () => {
      const r = load(path);
      expect(r.totals).toEqual({ pass: 15, fail: 0 });
      for (const c of r.cases) expect(c.verdict, `${c.id}: ${c.detail ?? ""}`).toBe("pass");
    });
  }
  test("host line anatomy is exact: blue ts, level padded-5 in level color, magenta identity column", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "levels/info-plain").outcome.line as string;
    expect(line.startsWith(`${ESC}[94m<ts>${ESC}[0m ${ESC}[36minfo ${ESC}[0m ${ESC}[95m[logfixture${ESC}[0m${ESC}[35m#1.0.0${ESC}[0m${ESC}[95m]${ESC}[0m`)).toBe(true);
    // identity column raw width 26: 18 chars of [logfixture#1.0.0] + 8 padding + 1 separator
    const plain = line.replaceAll(`${ESC}[94m`, "").replaceAll(`${ESC}[0m`, "").replaceAll(`${ESC}[36m`, "").replaceAll(`${ESC}[95m`, "").replaceAll(`${ESC}[35m`, "");
    expect(plain).toBe("<ts> info  [logfixture#1.0.0]         boot sequence started\n");
  });
  test("level colors are the contract: debug gray, info cyan, done green, warn yellow, error red", () => {
    const v = load(GOLDEN);
    const cases = Object.fromEntries(v.cases.map((c: { id: string }) => [c.id, c.outcome.line as string]));
    expect(cases["levels/debug-plain"]).toContain(`${ESC}[90mdebug${ESC}[0m`);
    expect(cases["levels/info-plain"]).toContain(`${ESC}[36minfo ${ESC}[0m`);
    expect(cases["levels/done-plain"]).toContain(`${ESC}[32mdone ${ESC}[0m`);
    expect(cases["levels/warn-plain"]).toContain(`${ESC}[33mwarn ${ESC}[0m`);
    expect(cases["levels/error-plain"]).toContain(`${ESC}[31merror${ESC}[0m`);
  });
  test("tags render amber after the identity column", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "tags/warn-multi-tag").outcome.line as string;
    expect(line).toContain(`${ESC}[38;5;214m[boot]${ESC}[0m ${ESC}[38;5;214m[nats]${ESC}[0m retrying connection`);
  });
  test("meta inspect is multiline, indent-2, insertion order, inspect colors with 39-reset", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "meta/error-nested").outcome.line as string;
    expect(line).toContain(`write failed\n  {\n    entity: ${ESC}[32m'test_item'${ESC}[39m,\n    detail: {\n      code: ${ESC}[32m'ERR01'${ESC}[39m,\n      retryable: ${ESC}[33mfalse${ESC}[39m\n    },\n    attempts: [\n      ${ESC}[33m1${ESC}[39m,\n      ${ESC}[33m2${ESC}[39m\n    ]\n  }\n`);
  });
  test("error stack renders gray-90 as one indented block", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "meta/error-stack").outcome.line as string;
    expect(line).toContain(`fatal\n${ESC}[90m  Error: fatal\n      at serve (unknown)\n      at boot (app.ts:1:1)${ESC}[0m\n`);
  });
  test("NO_COLOR strips every escape but keeps the byte-exact layout", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "color-off/info-plain").outcome.line as string;
    expect(line).toBe("<ts> info  [logfixture#1.0.0]         boot sequence started\n");
    expect(line).not.toContain(ESC);
  });
  test("floor logger: ext-json single-line dim meta, no separator space before msg", () => {
    const v = load(GOLDEN);
    const line = v.cases.find((c: { id: string }) => c.id === "floor/info-with-meta").outcome.line as string;
    // floor column padding is exactly to width 26 then the message — no extra separator
    expect(line).toContain(`${ESC}[95m]${ESC}[0m        library diagnostic${ESC}[2m {"key":"value","count":3}${ESC}[0m\n`);
  });
});
