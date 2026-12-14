/** extract-logger-format — golden extraction driver (never hand-edited output). */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { LOGGER_CASES, executeLoggerCase } from "./logger-format-fixture.ts";

const outDir = join(__dirname, "..", "golden", "logger-format");
mkdirSync(outDir, { recursive: true });
const cases: unknown[] = [];
for (const c of LOGGER_CASES) {
  const outcome = executeLoggerCase(c);
  cases.push({
    id: c.id,
    input: { layer: c.layer, level: c.level, msg: c.msg, meta: c.meta ?? null, tags: c.tags ?? null, color: c.color },
    outcome,
  });
  console.log(`extracted ${c.id}`);
}
const vectors = {
  surface: "logger-format",
  version: 1,
  masking: { timestamps: "<ts> replaces ISO-8601 UTC — volatile in-line string mask, applied testee-side byte-identically in both languages" },
  cases,
};
writeFileSync(join(outDir, "vectors.json"), JSON.stringify(vectors, null, 2) + "\n");
console.log(`golden written: ${LOGGER_CASES.length} cases`);
