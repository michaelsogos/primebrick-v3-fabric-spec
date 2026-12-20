/**
 * extract-iana-pair-validation — behavioral golden extraction for the
 * datetime/zone atomic-pair enforcement surface. Executes the case
 * catalog through the REAL validation stack (core checkEntityFields +
 * sdk entityFieldValidator over the REAL class-derived served meta) via
 * the shared fixture path, writes golden/iana-pair-validation/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeIanaPairScenario, type IanaPairScenario } from "./iana-pair-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const T = "2026-03-15T10:00:00.000Z";
const ZONE = "Europe/Rome";
const TITLE = "valid-title";

const CASES: { id: string; scenario: IanaPairScenario }[] = [
  {
    id: "create/complete-pair-accepted",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE, starts_at: T, starts_at_tz: ZONE } } },
  },
  {
    id: "create/instant-alone-refused-on-zone",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE, starts_at: T } } },
  },
  {
    id: "create/zone-alone-refused-on-instant",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE, starts_at_tz: ZONE } } },
  },
  {
    id: "create/neither-present-coherent",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE } } },
  },
  {
    id: "create/both-null-coherent",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE, starts_at: null, starts_at_tz: null } } },
  },
  {
    id: "create/instant-with-null-zone-coherent",
    scenario: { op: { kind: "validate", phase: "create", entity: { title: TITLE, starts_at: T, starts_at_tz: null } } },
  },
  {
    id: "update/instant-alone-still-refused",
    scenario: { op: { kind: "validate", phase: "update", entity: { starts_at: T } } },
  },
  {
    id: "update/complete-pair-accepted",
    scenario: { op: { kind: "validate", phase: "update", entity: { starts_at: T, starts_at_tz: ZONE } } },
  },
];

const cases = [];
for (const c of CASES) {
  const outcome = await executeIanaPairScenario(c.scenario);
  cases.push({ id: c.id, input: c.scenario, outcome: maskWriteVolatileDeep(outcome) });
  process.stdout.write(`extracted ${c.id}\n`);
}
mkdirSync("golden/iana-pair-validation", { recursive: true });
writeFileSync(
  "golden/iana-pair-validation/vectors.json",
  JSON.stringify(
    {
      surface: "iana-pair-validation",
      version: 1,
      generated_by: "tools/extract-iana-pair-validation.ts — extraction output, never hand-edit",
      cases,
    },
    null,
    1,
  ) + "\n",
);
process.stdout.write("golden/iana-pair-validation/vectors.json written\n");
