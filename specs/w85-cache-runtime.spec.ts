/**
 * w85-cache-runtime.spec.ts — END-USER contract of the W8.5 wave
 * (plan arch-polyglot-python-microservices.md §13.122).
 *
 * The end user is anyone whose tables load fast under pressure: the system
 * serves hot rows from Redis instead of hitting the database every time —
 * and the moment anyone writes, every copy of the old data vanishes. The
 * cache must NEVER corrupt the truth: if Redis dies, everything keeps
 * working, just slower.
 *
 * End-user truth encoded here:
 *  1. the surface exists with its 8 cases, extraction-generated;
 *  2. the frozen outcomes carry the probed facts — key format verbatim,
 *     hit serves the cached truth within TTL (out-of-band writes invisible),
 *     type degradation on hits (bigint/Date arrive as strings), update
 *     invalidates, add never invalidates, cache-down fallthrough both ways,
 *     conflict eviction self-heals;
 *  3. volatile content positionally masked — extraction byte-stable;
 *  4. the ts reference measured green on all 8;
 *  5. python measured on the same census — frontier public;
 *  6. the public scoreboard carries the surface per-case.
 */
import { test, expect, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";

const vectors = () => JSON.parse(readFileSync("golden/cache-runtime/vectors.json", "utf8"));
const W85_IDS = [
  "read/miss-populates-cache",
  "read/hit-serves-cached-truth",
  "read/non-cached-entity-passes-through",
  "write/update-invalidates-prefix",
  "write/add-never-invalidates",
  "failure/cache-down-read-falls-through",
  "failure/cache-down-write-succeeds",
  "conflict/guarded-write-evicts-key",
];

interface Outcome {
  kind: string;
  ops?: { kind: string; result?: Record<string, unknown>; error?: string }[];
  warns?: string[];
  redis: { keys: string[]; entries: unknown[] };
}

describe("W8.5 — cache-runtime is a permanent censused surface", () => {
  test("the golden corpus carries the 8 cache cases — extraction-generated, never hand-written", () => {
    expect(existsSync("golden/cache-runtime/vectors.json")).toBe(true);
    const v = vectors();
    expect(v.cases.length).toBe(8);
    expect(v.generated_by).toContain("extract");
    const ids = v.cases.map((c: { id: string }) => c.id);
    for (const id of W85_IDS) expect(ids, `${id} missing`).toContain(id);
  });

  test("the frozen outcomes carry the probed cache facts", () => {
    const v = vectors();
    const byId = new Map<string, Outcome>(v.cases.map((c: { id: string; outcome: Outcome }) => [c.id, c.outcome]));

    // miss populates: after the first read the key exists in Redis in the
    // exact contract shape `dal:{table}:{uuid}` carrying data + etag
    const miss = byId.get("read/miss-populates-cache")!;
    expect(miss.redis.keys.length).toBe(1);
    expect(miss.redis.keys[0]).toMatch(/^dal:cache_items:<uuid-\d+>$/);
    const entries = miss.redis.entries as unknown as { key: string; entry: { data?: unknown } | null }[];
    expect(entries.length).toBe(1);
    expect(entries[0]!.key).toBe(miss.redis.keys[0]!);
    expect(entries[0]!.entry).toBeDefined();
    expect("data" in (entries[0]!.entry as object)).toBe(true);

    // hit serves the cached truth: the row was mutated out-of-band but the
    // second read still returns the cached name — the cache is the truth
    // within TTL. And the round-trip degrades types: bigint/Date as strings.
    const hit = byId.get("read/hit-serves-cached-truth")!;
    const hitRow = hit.ops![1]!.result as Record<string, unknown>;
    expect(hitRow.name).toBe("cached-original");
    expect(typeof hitRow.big_val).toBe("string");
    expect(typeof hitRow.created_at).toBe("string");

    // update invalidates the whole entity prefix: no key survives
    const upd = byId.get("write/update-invalidates-prefix")!;
    expect(upd.redis.keys.length).toBe(0);

    // add never invalidates — the primed key survives the insert of a new row
    const add = byId.get("write/add-never-invalidates")!;
    expect(add.redis.keys.length).toBe(1);

    // non-cached entity: zero cache keys materialize, ever
    const plain = byId.get("read/non-cached-entity-passes-through")!;
    expect(plain.redis.keys.length).toBe(0);

    // cache down: the read still returns the correct DB row, with a warn
    const downRead = byId.get("failure/cache-down-read-falls-through")!;
    expect(downRead.kind).toBe("returned");
    expect(downRead.ops![0]!.result).toBeDefined();
    expect(downRead.warns!.some((w) => w.includes("[cache]"))).toBe(true);

    // cache down: the write succeeds and persists
    const downWrite = byId.get("failure/cache-down-write-succeeds")!;
    expect(downWrite.kind).toBe("returned");

    // conflict eviction: the stale-version write fails ERR01 and the key is gone
    const conflict = byId.get("conflict/guarded-write-evicts-key")!;
    expect(conflict.kind).toBe("thrown");
    expect(conflict.ops![conflict.ops!.length - 1]!.error).toContain("Optimistic Concurrency");
    expect(conflict.redis.keys.length).toBe(0);
  });

  test("volatile content is positionally masked — no raw uuidv7 bytes in frozen outcomes", () => {
    const v = vectors();
    const text = JSON.stringify(v.cases)
      .replaceAll("00000000-0000-7000-8000-0000000000aa", "<a>")
      .replaceAll("00000000-0000-7000-8000-0000000000bb", "<b>");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  test("ts reference measured green on the full surface — 8/8", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/cache-runtime.json", "utf8"));
    expect(report.totals).toEqual({ pass: 8, fail: 0 });
  });

  test("python measured on the same census — the frontier is public, never assumed", () => {
    const report = JSON.parse(readFileSync("harness/out/compliance/cache-runtime.py.json", "utf8"));
    expect(report.totals.pass + report.totals.fail).toBe(8);
  });

  test("the public scoreboard carries the surface per-case", () => {
    const matrix = JSON.parse(readFileSync("compliance/matrix.json", "utf8"));
    const row = matrix.surfaces.find((s: { surface: string }) => s.surface === "cache-runtime");
    expect(row, "surface missing from the public matrix").toBeDefined();
    expect(row.cases.length).toBe(8);
    expect(row.totals).toEqual({ pass: 8, fail: 0 });
    const names = new Set(row.cases.map((c: { name: string }) => c.name));
    for (const id of W85_IDS) expect(names, `${id} must be public`).toContain(`cache-runtime/${id}`);
  });
});
