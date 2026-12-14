/** logger-format worker — invokes the REAL sdk/core logger formatters in a
 * fresh process (color detection is a module-load-time constant, so the
 * parent spawns one worker per case with the case color env).
 * stdin: one JSON line {layer, level, msg, meta?, tags?, format?}
 * stdout: one JSON line {line, stream_meta:{level}} — exact formatted bytes. */
import { formatLine, setLogOptions, logger as hostLogger } from "../../primebrick-v3-sdk/src/lifecycle/logger.ts";
import { wireCoreConsoleTransport, logger as coreLogger } from "../../primebrick-v3-core/src/logger.ts";

setLogOptions({ service: "logfixture", version: "1.0.0", level: "debug" });

let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const req = JSON.parse(input.trim());
  if (req.layer === "floor") {
    const lines: string[] = [];
    for (const m of ["debug", "info", "warn", "error"] as const) {
      const orig = console[m].bind(console);
      console[m] = ((...args: unknown[]) => { lines.push(args.map(String).join(" ")); }) as never;
      void orig;
    }
    wireCoreConsoleTransport({ service: "logfixture", version: "1.0.0" });
    (coreLogger as never)[req.level](req.msg, req.meta ?? undefined);
    const line = lines.join("\n") + (lines.length ? "\n" : "");
    process.stdout.write(JSON.stringify({ line }) + "\n");
    return;
  }
  const meta = req.meta ? { ...req.meta } : undefined;
  if (meta && req.tags) (meta as Record<string, unknown>).tags = req.tags;
  else if (req.tags) {
    const line = formatLine(req.level, req.msg, { tags: req.tags });
    process.stdout.write(JSON.stringify({ line }) + "\n");
    return;
  }
  const line = formatLine(req.level, req.msg, meta as never);
  process.stdout.write(JSON.stringify({ line }) + "\n");
});
