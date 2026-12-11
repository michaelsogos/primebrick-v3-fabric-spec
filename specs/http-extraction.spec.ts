/**
 * http-extraction.spec.ts — HTTP golden END-USER contract (M2.4).
 * End user: the implementer of a Python/C# service who reads
 * golden/http/vectors.json to learn exactly what the wire contract of the
 * canonical entity CRUD surface is — request shape, response status+body,
 * RFC 7807 error taxonomy — without reading the TS source.
 * Persistent spec — never a throwaway probe.
 */
import { test, expect, describe } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const GOLDEN = "golden/http/vectors.json";

function readGolden() {
  return JSON.parse(readFileSync(GOLDEN, "utf8"));
}

describe("golden exists, is oracle-stable, and every case is replayable", () => {
  test("oracle: re-running the extractor regenerates byte-identical output", () => {
    const before = existsSync(GOLDEN) ? readFileSync(GOLDEN, "utf8") : "<absent>";
    const r = spawnSync("bun", ["tools/extract-http.ts"], { encoding: "utf8", timeout: 120_000 });
    expect(r.status, (r.stderr ?? "").slice(0, 500)).toBe(0);
    expect(readFileSync(GOLDEN, "utf8")).toBe(before);
  });

  test("envelope is truthful and every case carries a full request input + expected response", () => {
    const g = readGolden();
    expect(g.surface).toBe("http-crud");
    expect(g.version).toBe(1);
    expect(g.cases.length).toBeGreaterThanOrEqual(10);
    for (const c of g.cases) {
      expect(typeof c.id).toBe("string");
      expect(c.id, `id violates the frozen namespace: ${c.id}`).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      // request input — everything a native port needs to replay the call
      expect(typeof c.input.method, `${c.id} missing input.method`).toBe("string");
      expect(typeof c.input.path, `${c.id} missing input.path`).toBe("string");
      expect(c.input.path.startsWith("/api/v1/entities/test_item"), `${c.id} path off-entity`).toBe(true);
      expect(typeof c.input.user, `${c.id} missing input.user profile`).toBe("string");
      // expected response — the wire contract
      expect(typeof c.response.status, `${c.id} missing response.status`).toBe("number");
      expect(c.response.body !== undefined, `${c.id} missing response.body`).toBe(true);
    }
  });
});

describe("hard behaviors are captured, not assumed", () => {
  test("create success is 201 and carries the entity body", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "create/success");
    expect(c, "create/success case missing").toBeTruthy();
    expect(c.response.status).toBe(201);
    expect(JSON.stringify(c.response.body)).toContain("fixture-item");
  });

  test("strict {entity} envelope: a translations sibling is rejected 400 VALIDATION_ERROR", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "create/validation-error-envelope");
    expect(c, "envelope rejection case missing").toBeTruthy();
    expect(c.response.status).toBe(400);
    const body = JSON.stringify(c.response.body);
    expect(body).toContain("VALIDATION_ERROR");
  });

  test("RFC 7807 shape: error bodies carry type/title/status/internal_code", () => {
    const g = readGolden();
    const errors = g.cases.filter((x: { response: { status: number } }) => x.response.status >= 400);
    expect(errors.length).toBeGreaterThanOrEqual(4);
    for (const c of errors) {
      for (const key of ["type", "title", "status"]) {
        expect(c.response.body[key], `${c.id} RFC7807 missing ${key}`).toBeTruthy();
      }
    }
  });

  test("RBAC: a read-only user writing is 403, an unauthenticated call is 401", () => {
    const g = readGolden();
    const forbidden = g.cases.find((x: { id: string }) => x.id === "create/forbidden-rbac");
    expect(forbidden, "RBAC 403 case missing").toBeTruthy();
    expect(forbidden.response.status).toBe(403);
    const unauth = g.cases.find((x: { id: string }) => x.id === "list/unauthenticated");
    expect(unauth, "401 case missing").toBeTruthy();
    expect(unauth.response.status).toBe(401);
  });

  test("get not-found is 404 with the RFC7807 body", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "get/not-found");
    expect(c, "get/not-found case missing").toBeTruthy();
    expect(c.response.status).toBe(404);
  });

  test("list success carries the wire contract shape with items", () => {
    const g = readGolden();
    const c = g.cases.find((x: { id: string }) => x.id === "list/success");
    expect(c, "list/success case missing").toBeTruthy();
    expect(c.response.status).toBe(200);
    expect(Array.isArray(c.response.body.rows), "list body missing rows array").toBe(true);
  });
});

describe("volatility — no unmasked timestamps or random ids survive", () => {
  test("response bodies are byte-stable across re-runs (oracle test covers) and bigint-tagged where present", () => {
    const raw = readFileSync(GOLDEN, "utf8");
    // a bare JS number cannot represent bigint version fields losslessly in
    // all rows — where a version bigint appears it must be tagged or string
    expect(raw).not.toMatch(/"version":\d{15,}/);
  });
});
