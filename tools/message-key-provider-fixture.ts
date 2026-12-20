/** message-key-provider fixture — shared TS execution path for extraction and testee. */
import { MessageKeyProvider } from "../../primebrick-v3-sdk/dist/nats/message-key-provider.js";

export interface KeyProviderInput { scenario: string }
const PART_A = "fixture-part-a";
const MATERIAL_12 = { generation: 2, generations: { "1": "part-b-gen-1", "2": "part-b-gen-2" } };
const MATERIAL_23 = { generation: 3, generations: { "2": "part-b-gen-2", "3": "part-b-gen-3" } };
const MATERIAL_ABSENT_CURRENT = { generation: 4, generations: { "2": "part-b-gen-2", "3": "part-b-gen-3" } };
function b64(key: Buffer | Uint8Array | null): string | null { return key ? Buffer.from(key).toString("base64url") : null; }
function current(provider: MessageKeyProvider) {
  const c = provider.currentKey();
  return c ? { generation: c.generation, key: b64(c.key) } : null;
}
export async function executeKeyProviderScenario(input: KeyProviderInput): Promise<unknown> {
  let material: unknown = MATERIAL_12;
  const reader = async () => material as never;
  const provider = new MessageKeyProvider(reader, PART_A, 60_000);
  if (input.scenario === "missing-material-not-ready") material = null;
  if (input.scenario === "current-generation-absent-not-ready") material = MATERIAL_ABSENT_CURRENT;
  await provider.refresh();
  if (input.scenario === "boot-refresh-ready-current-key") return { ready: provider.ready(), current: current(provider) };
  if (input.scenario === "window-old-generation-openable") return { ready: provider.ready(), generation: 1, key: b64(provider.keyForGeneration(1)) };
  if (input.scenario === "refresh-rotation-swaps-current") {
    const before = current(provider);
    material = MATERIAL_23;
    await provider.refresh();
    return { before, after: current(provider), old_generation_key: b64(provider.keyForGeneration(2)) };
  }
  if (input.scenario === "missing-material-not-ready") return { ready: provider.ready(), current: current(provider), key_for_generation: b64(provider.keyForGeneration(2)) };
  if (input.scenario === "current-generation-absent-not-ready") return { ready: provider.ready(), current: current(provider) };
  if (input.scenario === "unknown-generation-miss") return { ready: provider.ready(), generation: 9, key: b64(provider.keyForGeneration(9)) };
  throw new Error(`unknown scenario ${input.scenario}`);
}
