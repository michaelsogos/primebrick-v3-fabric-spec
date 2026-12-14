/**
 * extract-entity-crud-core — regenerate golden/entity-crud-core/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { maskWriteVolatileDeep } from "./write-fixture.js";
import { executeEntityScenario, type EntityScenarioInput } from "./entity-crud-fixture.js";

interface CaseDef {
  id: string;
  input: EntityScenarioInput;
}

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const BASE = "/api/v1/entities/fixture_entity";

const CASES: CaseDef[] = [
  {
    id: "happy/list-bracket-query-echo",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "GET", path: `${BASE}/list?filters[0][field]=name&filters[0][op]==&page=1` }],
    },
  },
  {
    id: "happy/get-single",
    input: { op_kind: "entity_scenario", probes: [{ method: "GET", path: `${BASE}/${UUID}` }] },
  },
  {
    id: "happy/create-envelope",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: BASE, body: { entity: { name: "fixture" } } }],
    },
  },
  {
    id: "happy/update-envelope",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "PUT", path: `${BASE}/${UUID}`, body: { entity: { name: "renamed" } } }],
    },
  },
  {
    id: "happy/delete-versioned-reasons",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "DELETE", path: `${BASE}/${UUID}?version=3&reasons[deleted_at]=reason.obsolete` }],
    },
  },
  {
    id: "happy/meta-assembly",
    input: {
      op_kind: "entity_scenario",
      meta: {
        uid: "uuid",
        fields: [
          { key: "uuid", type: "uuid", label_key: "field.uuid" },
          { key: "name", type: "string", label_key: "field.name" },
        ],
      },
      probes: [{ method: "GET", path: `${BASE}/meta` }],
    },
  },
  {
    id: "denial/version-required",
    input: { op_kind: "entity_scenario", probes: [{ method: "DELETE", path: `${BASE}/${UUID}` }] },
  },
  {
    id: "denial/reason-malformed",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "DELETE", path: `${BASE}/${UUID}?version=3&reasons[deleted_at]=` }],
    },
  },
  {
    id: "denial/envelope-required",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: BASE, body: { name: "no-envelope" } }],
    },
  },
  {
    id: "denial/uuid-param-invalid",
    input: { op_kind: "entity_scenario", probes: [{ method: "GET", path: `${BASE}/not-a-uuid` }] },
  },
  {
    id: "shape/bracket-query-nested-arrays",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "GET", path: `${BASE}/list?search_in[]=a&search_in[]=b&a=1&a=2&nested[x][y]=z` }],
    },
  },
  {
    id: "shape/permission-absent-route-missing",
    input: {
      op_kind: "entity_scenario",
      permissions: { get: false },
      probes: [{ method: "GET", path: `${BASE}/${UUID}` }],
    },
  },
  {
    id: "construction/export-without-meta-throws",
    input: { op_kind: "construct", permissions: { export: ["fixture_entity.export"] } },
  },
  {
    id: "construction/duplicate-nonclonable-throws",
    input: { op_kind: "construct", permissions: { duplicate: ["fixture_entity.duplicate.bulk"] } },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeEntityScenario(def.input);
    // The golden stores outcomes ALREADY masked per-case — identical positional rule runner-side (W13 lesson).
    cases.push({ id: def.id, input: def.input, outcome: maskWriteVolatileDeep(outcome) });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/entity-crud-core", { recursive: true });
  writeFileSync(
    "golden/entity-crud-core/vectors.json",
    JSON.stringify({ surface: "entity-crud-core", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
