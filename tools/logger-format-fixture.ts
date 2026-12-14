/** logger-format shared fixture — case catalog + parent runner.
 * Spawns one worker subprocess per case (fresh module-load color detection),
 * masks volatile timestamps with a stable placeholder. */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export interface LoggerCase {
  id: string;
  layer: "host" | "floor";
  level: string;
  msg: string;
  meta?: Record<string, unknown>;
  tags?: string[];
  color: boolean;
}

export const LOGGER_CASES: LoggerCase[] = [
  { id: "levels/debug-plain", layer: "host", level: "debug", msg: "probing subsystem state", color: true },
  { id: "levels/info-plain", layer: "host", level: "info", msg: "boot sequence started", color: true },
  { id: "levels/done-plain", layer: "host", level: "done", msg: "migrations applied", color: true },
  { id: "levels/warn-plain", layer: "host", level: "warn", msg: "key material not readable yet", color: true },
  { id: "levels/error-plain", layer: "host", level: "error", msg: "fatal boot failure", color: true },
  { id: "tags/info-single-tag", layer: "host", level: "info", msg: "listening", tags: ["core"], color: true },
  { id: "tags/warn-multi-tag", layer: "host", level: "warn", msg: "retrying connection", tags: ["boot", "nats"], color: true },
  { id: "meta/info-simple", layer: "host", level: "info", msg: "http server up", meta: { port: 3010, host: "127.0.0.1" }, color: true },
  { id: "meta/error-nested", layer: "host", level: "error", msg: "write failed", meta: { entity: "test_item", detail: { code: "ERR01", retryable: false }, attempts: [1, 2] }, color: true },
  { id: "meta/error-stack", layer: "host", level: "error", msg: "fatal", meta: { stack: "Error: fatal\n    at serve (unknown)\n    at boot (app.ts:1:1)" }, color: true },
  { id: "meta/warn-empty-object", layer: "host", level: "warn", msg: "empty meta renders nothing", meta: {}, color: true },
  { id: "color-off/info-plain", layer: "host", level: "info", msg: "boot sequence started", color: false },
  { id: "color-off/meta-nested", layer: "host", level: "error", msg: "write failed", meta: { entity: "test_item", detail: { code: "ERR01", retryable: false } }, color: false },
  { id: "floor/info-with-meta", layer: "floor", level: "info", msg: "library diagnostic", meta: { key: "value", count: 3 }, color: true },
  { id: "floor/warn-no-meta", layer: "floor", level: "warn", msg: "library warning", color: true },
];

const TS_MASK = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;

export function maskVolatile(line: string): string {
  return line.replace(TS_MASK, "<ts>");
}

export function executeLoggerCase(c: LoggerCase): { line: string } {
  const worker = join(__dirname, "logger-format-worker.ts");
  const env = { ...process.env };
  delete env.NO_COLOR;
  delete env.FORCE_COLOR;
  if (c.color) env.FORCE_COLOR = "1";
  else env.NO_COLOR = "1";
  const payload = JSON.stringify({ layer: c.layer, level: c.level, msg: c.msg, meta: c.meta, tags: c.tags }) + "\n";
  const r = spawnSync("bun", [worker], { input: payload, env, encoding: "utf8", timeout: 15000 });
  if (r.status !== 0) throw new Error(`worker failed: ${r.stderr?.slice(0, 300)}`);
  const out = JSON.parse(r.stdout.trim().split("\n").pop()!);
  return { line: maskVolatile(out.line) };
}
