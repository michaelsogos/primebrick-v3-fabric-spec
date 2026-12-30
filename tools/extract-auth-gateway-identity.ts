/**
 * extract-auth-gateway-identity — golden extraction of the auth
 * gateway-identity behavioral contract from the TypeScript reference
 * implementation. Pure surface: fixture inputs, no broker, deterministic
 * offline extraction. Never hand-edited output.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeAuthScenario, type AuthScenarioInput } from "./auth-gateway-identity-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

const FULL_USER = {
  id: "b3f7c2a1-1111-4a2b-9c3d-000000000042",
  idp_code: "9a1b2c3d-5555-4e6f-8a7b-0000000000c1",
  email: "alice.rossi@example.com",
  name: "Alice Rossi",
  roles: ["admin", "crm-manager"],
  permissions: ["customer.read.all", "customer.update.single", "crm.customer_contact.read.all"],
  isAdmin: true,
  isSystem: false,
  idp_org: "acme",
  idp_username: "alice.rossi",
  locale: "it-IT",
};

const FULL_HEADERS = {
  "x-user-id": FULL_USER.id,
  "x-user-email": FULL_USER.email,
  "x-user-name": FULL_USER.name,
  "x-user-roles": "admin,crm-manager",
  "x-user-idp-code": FULL_USER.idp_code,
  "x-user-idp-org": FULL_USER.idp_org,
  "x-user-idp-username": FULL_USER.idp_username,
  "x-user-permissions": "customer.read.all,customer.update.single,crm.customer_contact.read.all",
  "x-user-is-admin": "true",
  "x-user-is-system": "false",
  "x-user-locale": "it-IT",
};

const CATALOG: Array<{ id: string; input: AuthScenarioInput }> = [
  // ORDERING CONTRACT (fixture header): cache scenarios in this exact order —
  // the module port must be uninitialized for the first one.
  { id: "cache/load-before-init-throws", input: { op_kind: "cache_load_before_init" } },
  { id: "cache/get-before-load-throws", input: { op_kind: "cache_get_before_load" } },
  { id: "cache/load-invalidate-reload", input: { op_kind: "cache_load_invalidate_reload" } },
  { id: "serialize/full-user-exact-headers", input: { op_kind: "serialize", user: FULL_USER } },
  {
    id: "serialize/minimal-user-optional-fields-absent",
    input: {
      op_kind: "serialize",
      user: {
        id: "00000000-0000-4000-8000-000000000000",
        idp_code: "system",
        email: null,
        name: null,
        roles: [],
        permissions: [],
        isAdmin: false,
        isSystem: true,
        idp_org: null,
        idp_username: null,
      },
    },
  },
  {
    id: "serialize/org-team-scoped-headers-emitted",
    input: {
      op_kind: "serialize",
      user: {
        ...FULL_USER,
        org_uuid: "c4f8a1b2-2222-4a3b-8c4d-0000000000aa",
        team_uuids: ["11111111-3333-4a4b-9c5d-0000000000a1", "22222222-4444-4a5b-ac6d-0000000000a2"],
      },
    },
  },
  {
    id: "serialize/empty-team-uuids-header-absent",
    input: { op_kind: "serialize", user: { ...FULL_USER, team_uuids: [] } },
  },
  { id: "deserialize/full-headers-exact-user", input: { op_kind: "deserialize", headers: FULL_HEADERS } },
  {
    id: "deserialize/org-team-headers-exact-parse",
    input: {
      op_kind: "deserialize",
      headers: {
        ...FULL_HEADERS,
        "x-user-org-uuid": "c4f8a1b2-2222-4a3b-8c4d-0000000000aa",
        "x-user-team-uuids": "11111111-3333-4a4b-9c5d-0000000000a1,22222222-4444-4a5b-ac6d-0000000000a2",
      },
    },
  },
  { id: "deserialize/missing-headers-empty-user", input: { op_kind: "deserialize", headers: {} } },
  { id: "verify/resolved-user-pass-through", input: { op_kind: "verify", headers: FULL_HEADERS } },
  { id: "verify/missing-identity-user-context-missing", input: { op_kind: "verify", headers: {} } },
];

const cases = [];
for (const c of CATALOG) {
  const outcome = maskWriteVolatileDeep(await executeAuthScenario(c.input));
  cases.push({ id: c.id, input: c.input, outcome });
  console.log(`extracted ${c.id}`);
}

mkdirSync("golden/auth-gateway-identity", { recursive: true });
writeFileSync(
  "golden/auth-gateway-identity/vectors.json",
  JSON.stringify(
    {
      surface: "auth-gateway-identity",
      version: 1,
      generated_by: "tools/extract-auth-gateway-identity.ts — real serializer/verify/auth-config units on fixture inputs, never hand-edited",
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`golden/auth-gateway-identity/vectors.json — ${cases.length} cases`);
process.exit(0);
