/**
 * W-TYPES.1 — the contract-layer tribunal: composition authoring types.
 *
 * The runtime census is blind to types by construction — both TypeScript
 * and python erase them at runtime. The contract layer therefore needs its
 * own measurement instrument: the static typechecker AS oracle. This spec
 * runs mypy inside the dev container over frozen authoring fragments and
 * measures the contract clauses end-user true:
 *
 *   - POSITIVE fragments (canonical correct brick authoring — they double
 *     as DX documentation) must typecheck CLEAN against the real sdk.
 *   - NEGATIVE fragments (one seeded authoring error each — missing
 *     required field, camelCase leak, non-conforming service, wrong
 *     permission type, out-of-vocabulary action/method, the raw-dict sin)
 *     must be REJECTED with the expected error code. The error code is the
 *     measured contract; mypy wording is version-coupled and never frozen.
 *
 * Plus the refactor-purity proof: the boilerplate brick's composed OpenAPI
 * document must remain byte-identical to the golden frozen BEFORE the
 * typed migration — the composition input changed shape, never behavior.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const FRAGMENTS_DIR = "golden/types-composition/fragments";
const GOLDEN_OPENAPI = "golden/types-composition/boilerplate-openapi.pre-types.json";

/** Per-fragment expectation: positive fragments expect zero errors;
 *  negative fragments expect these error codes present (unordered, codes
 *  may repeat across lines — the set is the contract). */
const EXPECTATIONS: Record<string, { clean?: boolean; codes?: string[] }> = {
  "pos_canonical_authoring.py": { clean: true },
  "neg_missing_permissions.py": { codes: ["call-arg"] },
  "neg_camelcase_leak.py": { codes: ["call-arg"] },
  "neg_service_not_protocol.py": { codes: ["arg-type"] },
  "neg_permission_wrong_type.py": { codes: ["arg-type"] },
  "neg_unknown_permission_action.py": { codes: ["call-arg"] },
  "neg_rpc_wrong_method.py": { codes: ["arg-type"] },
  "neg_input_raw_dict.py": { codes: ["arg-type"] },
  "neg_schemas_wrong_shape.py": { codes: ["arg-type"] },
};

const ERROR_RE = /^([^:]+\.py):(\d+): error: .*\[([a-z0-9\-]+)\]\s*$/;

function runMypyBatch(): { perFile: Map<string, string[]>; raw: string } {
  const fragments = readdirSync(FRAGMENTS_DIR).filter((f) => f.endsWith(".py"));
  const args = [
    "run", "--rm",
    "-v", "D:/git/primebrick/primebrick-v3-sdk-py/src:/libs/sdk/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-dal-py/src:/libs/dal/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-core-py/src:/libs/core/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-fabric-spec/golden/types-composition/fragments:/fragments:ro",
    "-e", "MYPYPATH=/libs/sdk/src:/libs/dal/src:/libs/core/src",
    "primebrick-py-boilerplate:dev",
    "sh", "-c",
    `pip install --quiet mypy==1.18.1 2>/dev/null; cd /tmp && python -m mypy --ignore-missing-imports --no-error-summary --show-error-codes --no-color-output --cache-dir=/tmp/mypy-cache-wtypes ${fragments.map((f) => `/fragments/${f}`).join(" ")} 2>&1 || true`,
  ];
  const proc = spawnSync("docker", args, { encoding: "utf8", timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
  const raw = (proc.stdout ?? "") + (proc.stderr ?? "");
  const perFile = new Map<string, string[]>();
  for (const line of raw.split(String.fromCharCode(10))) {
    const m = ERROR_RE.exec(line.trim().replace(/^\/fragments\//, ""));
    if (!m) continue;
    const file = m[1];
    const list = perFile.get(file) ?? [];
    list.push(m[3]);
    perFile.set(file, list);
  }
  return { perFile, raw };
}

function runCompositionDump(): string {
  const args = [
    "run", "--rm",
    "-v", "D:/git/primebrick/primebrick-us-v3/py-boilerplate/src:/brick/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-sdk-py/src:/libs/sdk/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-dal-py/src:/libs/dal/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-core-py/src:/libs/core/src:ro",
    "-v", "D:/git/primebrick/primebrick-v3-fabric-spec/tools:/tools:ro",
    "-e", "PYTHONPATH=/brick/src:/libs/sdk/src:/libs/dal/src:/libs/core/src",
    "primebrick-py-boilerplate:dev",
    "python", "/tools/dump-composition-spec.py",
  ];
  const proc = spawnSync("docker", args, { encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  if (proc.status !== 0) throw new Error(`composition dump failed: ${(proc.stderr ?? "").slice(0, 400)}`);
  return proc.stdout ?? "";
}

// one batch for the whole file — mypy cold-start dominates; never per-test
let batch: { perFile: Map<string, string[]>; raw: string } | null = null;
function getBatch() {
  if (!batch) batch = runMypyBatch();
  return batch;
}

describe("W-TYPES.1 — composition authoring contract tribunal", () => {
  test("the batch itself ran — and the measurement is never vacuous", () => {
    const { perFile, raw } = getBatch();
    expect(raw.length).toBeGreaterThan(0);
    // ANTI-VACUITY: when the sdk fails to resolve (MYPYPATH broken, mount
    // missing), --ignore-missing-imports turns the sdk into Any and
    // EVERYTHING typechecks — positives pass vacuously, negatives produce
    // nothing. The guard: negative fragments MUST carry attributed errors;
    // if none do, the harness is broken, never green. mypy does NOT read
    // PYTHONPATH — MYPYPATH is the only resolution channel (measured
    // 2026-12-21: PYTHONPATH-mounted sdk produced a tribunal that passed
    // the positive fragment against contracts that did not exist).
    const negativeFiles = Object.keys(EXPECTATIONS).filter((f) => !EXPECTATIONS[f].clean);
    const attributedNegatives = negativeFiles.filter((f) => (perFile.get(f) ?? []).length > 0);
    expect(
      attributedNegatives.length,
      `negative fragments carry no attributed errors — the measurement is vacuous (sdk unresolved?). raw: ${raw.slice(0, 400)}`,
    ).toBeGreaterThanOrEqual(negativeFiles.length - 1);
  }, 280000);

  test("POSITIVE — the canonical correct authoring typechecks clean", () => {
    const { perFile } = getBatch();
    const errors = perFile.get("pos_canonical_authoring.py") ?? [];
    expect(errors, `canonical authoring must be clean — got codes: ${errors.join(",")}`).toEqual([]);
  }, 280000);

  for (const [file, expectation] of Object.entries(EXPECTATIONS)) {
    if (expectation.clean) continue;
    test(`NEGATIVE — ${file} rejected with ${expectation.codes!.join("+")}`, () => {
      const { perFile } = getBatch();
      const errors = perFile.get(file) ?? [];
      for (const code of expectation.codes!) {
        expect(errors, `${file} must be rejected with [${code}] — got: ${errors.join(",") || "(no errors — the typechecker is blind to this sin!)"}`).toContain(code);
      }
    });
  }

  test("byte-parity — the composed OpenAPI document is byte-identical to the pre-migration golden", () => {
    const golden = readFileSync(GOLDEN_OPENAPI, "utf8");
    const actual = runCompositionDump();
    expect(actual.length, "composition dump must produce the spec bytes").toBeGreaterThan(1000);
    expect(actual).toEqual(golden);
  });
});
