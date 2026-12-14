/**
 * extract-route-sse-stream — regenerate golden/route-sse-stream/vectors.json
 * from the REFERENCE implementation through the shared fixture. Never edit
 * the golden by hand.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { executeSseScenario, type SseScenarioInput } from "./route-sse-stream-fixture.js";

interface CaseDef {
  id: string;
  input: SseScenarioInput;
}

const probe = { method: "GET", path: "/api/v1/stream/events" };

const CASES: CaseDef[] = [
  {
    id: "happy/events-wire-format",
    input: {
      op_kind: "http_probe",
      probe,
      script: [
        { op: "send", event: { id: "snapshot:1", event: "snapshot", data: { services: [] } } },
        { op: "send", event: { event: "service.heartbeat", data: { name: "crm" } } },
        { op: "close" },
      ],
    },
  },
  {
    id: "happy/comment-wire-format",
    input: { op_kind: "http_probe", probe, script: [{ op: "comment", text: "keep-alive" }, { op: "close" }] },
  },
  {
    id: "happy/data-bigint-extjson",
    input: {
      op_kind: "http_probe",
      probe,
      script: [
        {
          op: "send",
          event: {
            event: "payload",
            data: { small: 42, big: { k: "bigint", v: "9007199254740993" }, nested: [{ k: "bigint", v: "5" }] },
          },
        },
        { op: "close" },
      ],
    },
  },
  {
    id: "happy/lazy-custom-header",
    input: {
      op_kind: "http_probe",
      probe,
      script: [
        { op: "set-header", name: "x-conversation-uuid", value: "conv-fixture-1" },
        { op: "send", event: { event: "text-delta", data: { text: "Hello" } } },
        { op: "close" },
      ],
    },
  },
  {
    id: "happy/close-noop-semantics",
    input: {
      op_kind: "http_probe",
      probe,
      script: [
        { op: "send", event: { event: "first", data: { n: 1 } } },
        { op: "close" },
        { op: "send", event: { event: "after-close", data: { n: 2 } } },
        { op: "comment", text: "after-close-comment" },
        { op: "close" },
      ],
    },
  },
  {
    id: "shape/sse-headers-exact",
    input: { op_kind: "http_probe", probe, script: [{ op: "send", event: { event: "e", data: {} } }, { op: "close" }] },
  },
  {
    id: "shape/no-json-envelope",
    input: { op_kind: "http_probe", probe, script: [{ op: "send", event: { event: "only", data: { x: 1 } } }, { op: "close" }] },
  },
];

async function main(): Promise<void> {
  const cases = [];
  for (const def of CASES) {
    const outcome = await executeSseScenario(def.input);
    cases.push({ id: def.id, input: def.input, outcome });
    console.log(`extracted ${def.id}`);
  }
  mkdirSync("golden/route-sse-stream", { recursive: true });
  writeFileSync(
    "golden/route-sse-stream/vectors.json",
    JSON.stringify({ surface: "route-sse-stream", version: 1, cases }, null, 2) + "\n",
  );
  console.log(`golden written: ${cases.length} cases`);
}

await main();
