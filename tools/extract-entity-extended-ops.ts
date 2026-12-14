/**
 * extract-entity-extended-ops — regenerate golden/entity-extended-ops/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { maskWriteVolatileDeep } from "./write-fixture.js";
import { executeExtendedScenario, type ExtendedScenarioInput } from "./entity-extended-fixture.js";

interface CaseDef {
  id: string;
  input: ExtendedScenarioInput;
}

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const UUID2 = "223e4567-e89b-42d3-a456-426614174000";
const BASE = "/api/v1/entities/fixture_entity";

const BULK_META = {
  uid: "uuid",
  columns: [
    { key: "uuid", type: "uuid", label_key: "field.uuid", order: 0 },
    { key: "name", type: "string", label_key: "field.name", order: 1 },
    { key: "updated_at", type: "datetime", label_key: "field.updated_at", order: 2, managed: true },
  ],
};

const UNIQUES_META = {
  uid: "uuid",
  columns: [
    { key: "uuid", type: "uuid", label_key: "field.uuid", order: 0 },
    { key: "email", type: "string", label_key: "field.email", order: 1, uniques: ["primary"] },
    { key: "tenant_id", type: "string", label_key: "field.tenant_id", order: 2, uniques: ["primary"] },
  ],
};

const CE_QS = "filters[0][field]=email&filters[0][op]==&filters[0][value]=a%40b.c&filters[1][field]=tenant_id&filters[1][op]==&filters[1][value]=t1";

const CASES: CaseDef[] = [
  {
    id: "happy/bulk-delete-echo",
    input: {
      op_kind: "entity_scenario",
      probes: [
        { method: "POST", path: `${BASE}/bulk-delete?reasons[deleted_at]=reason.obsolete`, body: { items: [{ uuid: UUID, version: 3 }] } },
      ],
    },
  },
  {
    id: "happy/bulk-restore-echo",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: `${BASE}/bulk-restore`, body: { items: [{ uuid: UUID, version: 0 }, { uuid: UUID2, version: 12 }] } }],
    },
  },
  {
    id: "happy/bulk-update-merged-set-echo",
    input: {
      op_kind: "entity_scenario",
      meta: BULK_META as never,
      probes: [{ method: "POST", path: `${BASE}/bulk-update`, body: { items: [{ uuid: UUID, version: 1 }], set: { name: "uniform" } } }],
    },
  },
  {
    id: "happy/duplicate-echo",
    input: {
      op_kind: "entity_scenario",
      service: { clonable: true },
      probes: [{ method: "POST", path: `${BASE}/duplicate`, body: { uuids: [UUID, UUID2] } }],
    },
  },
  {
    id: "happy/audit-paged-echo",
    input: { op_kind: "entity_scenario", probes: [{ method: "GET", path: `${BASE}/${UUID}/audit?page=2&limit=10` }] },
  },
  {
    id: "happy/audit-defaults-echo",
    input: { op_kind: "entity_scenario", probes: [{ method: "GET", path: `${BASE}/${UUID}/audit` }] },
  },
  {
    id: "happy/audit-actors-echo",
    input: {
      op_kind: "entity_scenario",
      service: { audit_actors: true },
      probes: [{ method: "GET", path: `${BASE}/audit-actors?page=2&search=ab` }],
    },
  },
  {
    id: "happy/check-exists-available",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true, check_exists_result: false },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists?${CE_QS}` }],
    },
  },
  {
    id: "happy/check-exists-taken",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true, check_exists_result: true },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists?${CE_QS}` }],
    },
  },
  {
    id: "denial/bulk-items-empty",
    input: { op_kind: "entity_scenario", probes: [{ method: "POST", path: `${BASE}/bulk-delete`, body: { items: [] } }] },
  },
  {
    id: "denial/bulk-items-bad-version",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: `${BASE}/bulk-delete`, body: { items: [{ uuid: UUID, version: -1 }] } }],
    },
  },
  {
    id: "denial/bulk-items-bad-uuid",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: `${BASE}/bulk-delete`, body: { items: [{ uuid: "nope", version: 1 }] } }],
    },
  },
  {
    id: "denial/bulk-update-empty-set",
    input: {
      op_kind: "entity_scenario",
      probes: [{ method: "POST", path: `${BASE}/bulk-update`, body: { items: [{ uuid: UUID, version: 1 }], set: {} } }],
    },
  },
  {
    id: "denial/bulk-update-non-allowlisted-column",
    input: {
      op_kind: "entity_scenario",
      meta: BULK_META as never,
      probes: [{ method: "POST", path: `${BASE}/bulk-update`, body: { items: [{ uuid: UUID, version: 1 }], set: { updated_at: "2026-01-01" } } }],
    },
  },
  {
    id: "denial/duplicate-body-invalid",
    input: {
      op_kind: "entity_scenario",
      service: { clonable: true },
      probes: [{ method: "POST", path: `${BASE}/duplicate`, body: { uuids: [] } }],
    },
  },
  {
    id: "denial/check-exists-no-filters",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists` }],
    },
  },
  {
    id: "denial/check-exists-member-op-not-equality",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists?filters[0][field]=email&filters[0][op]=!=&filters[0][value]=x` }],
    },
  },
  {
    id: "denial/check-exists-no-group-match",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists?filters[0][field]=email&filters[0][op]==&filters[0][value]=x` }],
    },
  },
  {
    id: "denial/check-exists-uid-wrong-op",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true },
      meta: UNIQUES_META as never,
      probes: [{ method: "GET", path: `${BASE}/check-exists?${CE_QS}&filters[2][field]=uuid&filters[2][op]==&filters[2][value]=${UUID}` }],
    },
  },
  {
    id: "shape/audit-actors-route-absent-without-capability",
    input: { op_kind: "entity_scenario", probes: [{ method: "GET", path: `${BASE}/audit-actors` }] },
  },
  {
    id: "shape/check-exists-route-absent-without-uniques",
    input: {
      op_kind: "entity_scenario",
      service: { check_exists: true },
      probes: [{ method: "GET", path: `${BASE}/check-exists?${CE_QS}` }],
    },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeExtendedScenario(def.input);
    // The golden stores outcomes ALREADY masked per-case — identical positional rule runner-side (W13 lesson).
    cases.push({ id: def.id, input: def.input, outcome: maskWriteVolatileDeep(outcome) });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/entity-extended-ops", { recursive: true });
  writeFileSync(
    "golden/entity-extended-ops/vectors.json",
    JSON.stringify({ surface: "entity-extended-ops", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
