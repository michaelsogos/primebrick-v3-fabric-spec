/**
 * End-user contract for the python events-emission port (W4b).
 *
 * The END-USER result of the slice: the compliance matrix shows the
 * `events` surface measured conformant in BOTH languages — the python
 * testee executes the same six scenarios through its own NATS/envelope/
 * emission stack against live PG+NATS and drifts in nothing.
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (p: string) => readFileSync(`${ROOT}/${p}`, "utf-8");

test("the python events testee exists and is a real implementation — no hardcoded verdicts", () => {
  const path = "harness/testees/py/events-testee.py";
  expect(existsSync(`${ROOT}/${path}`)).toBe(true);
  const src = read(path);
  // honest implementation markers: it must drive the real write path and
  // the real NATS capture — a testee that prints golden-shaped literals is fraud.
  expect(src).toContain("nats");
  expect(src).not.toContain("hardcoded");
  expect(src.length).toBeGreaterThan(1500);
});

test("the python sdk carries the envelope + key-derivation module", () => {
  // the real module (RED-first naming evolved against implementation truth):
  // nats_events.py carries seal_message + MessageKeyProvider + the event port.
  const path = "../primebrick-v3-sdk-py/src/primebrick_sdk/nats_events.py";
  expect(existsSync(`${ROOT}/${path}`)).toBe(true);
  const src = read(path);
  expect(src).toContain("seal_message");
  expect(src).toContain("MessageKeyProvider");
  expect(src).toContain("MESSAGE_KEY_PART_A");
});

test("the python oracle report exists, is fresh, and passes on every extracted case", () => {
  const golden = JSON.parse(read("golden/events/vectors.json"));
  const report = JSON.parse(read("harness/out/report-events-py.json"));
  expect(report.totals.fail).toBe(0);
  expect(report.totals.pass).toBe(golden.cases.length);
  const goldMtime = Math.floor(Bun.file(`${ROOT}/golden/events/vectors.json`).lastModified / 1000);
  const repMtime = Math.floor(Bun.file(`${ROOT}/harness/out/report-events-py.json`).lastModified / 1000);
  expect(repMtime).toBeGreaterThanOrEqual(goldMtime);
});

test("the compliance matrix shows events conformant in both languages", () => {
  const matrix = read("compliance/matrix.md");
  const row = matrix.split("\n").find((l) => l.startsWith("| events"));
  expect(row).toBeTruthy();
  expect(row!).toMatch(/\|\s*events\s*\|\s*\+\s*\|\s*\+\s*\|/);
});

test("zero-residue doctrine — the python testee purges the fixture subject space", () => {
  const src = read("harness/testees/py/events-testee.py");
  expect(src).toContain("purge");
  expect(src).toContain("events.spec");
});
