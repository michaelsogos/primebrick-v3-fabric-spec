/**
 * harness/run.ts — the central conformance runner (M1.4).
 * Usage: bun harness/run.ts <vectors.json> <testee-file> <report-out.json>
 *
 * Loads golden vectors, drives the testee subprocess over the stdio batch
 * protocol (harness/testee-protocol.md), compares outcomes per the frozen
 * comparison semantics, writes the verdict report, exit 0 iff zero failures.
 *
 * Comparison semantics (plan §16.4):
 *   ser — wire string byte-exact
 *   des — deep equality, object key ORDER-sensitive (wire order is contract)
 *   neg — error substring match from the "ext-json:" marker onward
 *         (the engine-specific exception-class prefix is NOT contractual);
 *         prefixes without the marker degrade to throws-only, annotated.
 */
import { maskMigVolatileDeep } from "../tools/migrations-fixture.ts";
import { maskWriteVolatileDeep } from "../tools/write-fixture.ts";
import { maskExportVolatileDeep } from "../tools/entity-export-fixture.ts";
import { maskEraVolatile } from "../tools/fle-erasure-fixture.ts";
import { openFieldValue as fleOracleOpen } from "../../primebrick-dal-v3/src/crypto/field-seal.ts";
import { InternalKmsProvider } from "../../primebrick-v3-sdk/src/kms/internal-kms-provider.ts";
import { RedisMeshRootStore } from "../../primebrick-v3-sdk/src/kms/redis-mesh-root-store.ts";
import { spawn, spawnSync } from "node:child_process";

// RS-W71 container doctrine: every measurement container carries a spec-*
// name and the prime-bricks-specs group label — attribution in census and
// group-lifecycle membership, never an anonymous orphan (user directive
// 2026-12-31). --rm still governs the normal death; name+label govern
// census, diagnostics and command-driven sweeps.
let dockerTesteeSeq = 0;
function specTesteeDockerArgs(lane: string): string[] {
  return ["--name", `spec-${lane}-testee-${process.pid}-${++dockerTesteeSeq}`,
    "--label", "com.docker.compose.project=prime-bricks-specs"];
}
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, relative, join, sep } from "node:path";

const [vectorsPath, testeeFile, outPath] = process.argv.slice(2);
if (!vectorsPath || !testeeFile || !outPath) {
  console.error("usage: bun harness/run.ts <vectors.json> <testee-file> <report-out.json>");
  process.exit(2);
}

type Desc = Record<string, unknown> & { k: string; v: unknown };
interface Golden {
  surface: string;
  ser: { id: string; input: Desc; wire: string }[];
  des: { id: string; wire: string; expect: Desc }[];
  neg: { id: string; wire: string; error_prefix: string }[];
}
const golden = JSON.parse(readFileSync(vectorsPath, "utf8")) as Golden;

// ── deep equality, order-sensitive on object keys ─────────────────────────
function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => deepEqual((a as never)[k], (b as never)[k]));
}

// ── drive the testee ──────────────────────────────────────────────────────
interface Response { id: string; ok: boolean; output?: never; error?: string }

// The runner is language-neutral: the testee file extension picks the
// interpreter. `.py` testees are python subprocesses; everything else is bun
// (the typescript reference). Additive — never a per-language fork of the
// comparison logic, judgment stays here regardless of testee language.
function testeeCommand(file: string): { cmd: string; args: string[] } {
  // PYTHON CONFORMANCE RUNS INSIDE THE DEV CONTAINER — doctrine, not option
  // (docs/ai/conformance-environment.md, W22 dev-container doctrine). The
  // testee executes in the same image the products run in, so host-native
  // drift (missing deps, interpreter version, platform asyncio behavior)
  // can never enter the conformance conversation — a host-python matrix
  // run is a corrupted artifact by construction. The docker target is the
  // DEFAULT: no env var is needed or wanted on the governed path.
  // PRIMEBRICK_PYTHON_TARGET=host is the explicit escape hatch (emergency
  // debugging only, never matrix regeneration); PRIMEBRICK_PYTHON_BIN then
  // selects the interpreter, defaulting to plain `python`.
  if (file.endsWith(".py")) {
    if (process.env.PRIMEBRICK_PYTHON_TARGET === "host") {
      return { cmd: process.env.PRIMEBRICK_PYTHON_BIN ?? "python", args: [file] };
    }
    return dockerTesteeCommand(file);
  }
  // CSHARP CONFORMANCE — composite testee IN THE PINNED DEV CONTAINER.
  // Compiled .NET lives in the container on Windows+SAC hosts — doctrine
  // canon (decimal-cs AGENTS.md), never a workaround: freshly built unsigned
  // assemblies are SAC-blocked on host deterministically (CS-W01 empirical
  // evidence: 0x800711C7 across three probe paths), so OS-to-libs control
  // happens where it is architecturally sanctioned. Build and execute both
  // run inside: one spawn, incremental artifacts cached on the host mount.
  if (file.endsWith(".cs")) {
    return csDockerTesteeCommand(file);
  }
  // RUST CONFORMANCE — composite testee IN THE PINNED DEV CONTAINER.
  // Compiled Rust lives in the container on Windows+SAC hosts — same
  // doctrine canon as the cs lane (unsigned freshly built binaries are
  // SAC-blocked on host deterministically). Cargo build and execute both
  // run inside: one spawn, incremental artifacts cached on the host mount
  // overlay (harness/out/rs-target), the source tree stays read-only.
  if (file.endsWith(".rs")) {
    return rsDockerTesteeCommand(file);
  }
  // GO CONFORMANCE — composite testee IN THE PINNED DEV CONTAINER.
  // Compiled Go lives in the container — same doctrine canon as the cs/rs
  // lanes. Build and execute both run inside: one spawn, the go build and
  // module caches in linux-native volumes (never the virtiofs bind — the
  // RS-W62 measurements hold byte-for-byte for the go toolchain), the
  // source tree stays read-only.
  if (file.endsWith(".go")) {
    return goDockerTesteeCommand(file);
  }
  return { cmd: "bun", args: [file] };
}

// The rust docker target mirrors the cs one shape-for-shape: read-only
// source mounts of the lane repo plus the implementation repos the
// composite path-references, cargo registry/git cache volumes mirroring
// the chain invocations, curated env forwarding. stdout is the PROTOCOL
// channel — build noise surfaces on stderr only when the build fails,
// then the run dies loud.
//
// CARGO_TARGET_DIR is a linux-native named volume, never the virtiofs
// bind — measured 2026-12-24 (rs-lane, lane plan ledger): the identical
// incremental rebuild after a one-file touch costs 72s through the bind
// vs 24s on the volume, and the warm no-op fingerprint scan alone costs
// 61s through the bind vs 0.7s on the volume (85×): every measure was
// paying a minute of pure mount overhead before compiling anything.
// Cargo's own target-dir locking serializes concurrent measures exactly
// as it did on the shared bind — no concurrency semantics change. The
// harness/out rw mount stays host-coherent: evidence artifacts are small
// outputs, not the hot path.
function rsDockerTesteeCommand(file: string): { cmd: string; args: string[] } {
  const image = process.env.PRIMEBRICK_RS_DOCKER_IMAGE ?? "primebrick-v3-core-rs:dev";
  const adapterId = file.replace(/\\/g, "/").split("/").pop()!.replace(/\.rs$/, "");
  const root = resolve(".."); // workspace root — same cwd convention as the python target
  const rel = relative(root, resolve(file));
  if (rel.startsWith("..")) throw new Error(`docker target: testee ${file} escapes workspace root ${root}`);
  // lane-aware, exact mirror of the cs target: the spec repo dir name is
  // derived from the testee path, never hardcoded — lane worktrees and the
  // main checkout both resolve, the sibling path math holds at /ws depth.
  const testeeRepo = rel.split(sep)[0]!;
  const containerRepo = `/ws/${testeeRepo}`;
  const args = ["run", "--rm", "-i", "--network", "host"];
  args.push(...specTesteeDockerArgs("rs"));
  // implementation repos the composite path-references — RS-W04 extended
  // the graph: core-rs now depends on primebrick-decimal-rs (the semantic
  // Decimal type of the extended value model) and the type-mapping testee
  // consumes primebrick-v3-dal-rs. Every path-dependency repo must be
  // mounted or cargo fails manifest resolution inside the container.
  for (const repo of [testeeRepo, "primebrick-v3-core-rs", "primebrick-v3-dal-rs", "primebrick-decimal-rs", "primebrick-v3-sdk-rs"]) {
    args.push("-v", `${join(root, repo).replace(/\\/g, "/")}:/ws/${repo}:ro`);
  }
  args.push("-v", `${join(root, testeeRepo, "harness", "out").replace(/\\/g, "/")}:${containerRepo}/harness/out:rw`);
  args.push("-v", "primebrick-rs-cargo-registry:/usr/local/cargo/registry");
  args.push("-v", "primebrick-rs-cargo-git:/usr/local/cargo/git");
  // env forwarding — curated, never wholesale: identical rule to the other
  // docker targets (service-coordinate suffixes only).
  const forwarded = new Map<string, string>();
  const plumbed = plumbedDatabaseUrl();
  if (plumbed) forwarded.set("DATABASE_URL", plumbed);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && /(_URL|_HOST|_PORT)$/.test(k)) forwarded.set(k, v);
  }
  for (const [k, v] of forwarded) args.push("-e", `${k}=${v}`);
  args.push("-v", "primebrick-rs-testee-target:/cargo-target");
  const target = "/cargo-target";
  const script = `CARGO_TARGET_DIR=${target} cargo build --release --locked --manifest-path ${containerRepo}/harness/testees/rs/Cargo.toml > /tmp/rs-testee-build.log 2>&1 || { cat /tmp/rs-testee-build.log >&2; exit 1; }; exec ${target}/release/rs-testee ${adapterId}`;
  args.push(image, "bash", "-c", script);
  return { cmd: "docker", args };
}

// The go docker target mirrors the rs one shape-for-shape: read-only
// source mounts of the lane repo plus the implementation repos the
// composite path-references, the shared linux-native go cache volumes
// (concurrency-safe in Go — measured in the go-lane TIC: two parallel
// builds rc=0×2, no per-instance volume needed), curated env forwarding.
// stdout is the PROTOCOL channel — build noise surfaces on stderr only
// when the build fails, then the run dies loud.
//
// Cache doctrine: GOMODCACHE/GOCACHE ride the same volumes the library
// chains use — incremental rebuilds never cross the NTFS wall because the
// go toolchain writes nothing into the checkout (unlike cargo target dirs,
// go build artifacts live entirely in GOCACHE). The composite itself is
// rebuilt per spawn — a no-op rebuild of two files costs milliseconds on
// the warm cache, correctness preferred over artifact reuse across lanes.
function goDockerTesteeCommand(file: string): { cmd: string; args: string[] } {
  const image = process.env.PRIMEBRICK_GO_DOCKER_IMAGE ?? "primebrick-v3-core-go:dev";
  const adapterId = file.replace(/\\/g, "/").split("/").pop()!.replace(/\.go$/, "");
  const root = resolve(".."); // workspace root — same cwd convention as the other targets
  const rel = relative(root, resolve(file));
  if (rel.startsWith("..")) throw new Error(`docker target: testee ${file} escapes workspace root ${root}`);
  // lane-aware, exact mirror of the rs target: the spec repo dir name is
  // derived from the testee path, never hardcoded — lane worktrees and the
  // main checkout both resolve, the sibling path math holds at /ws depth.
  const testeeRepo = rel.split(sep)[0]!;
  const containerRepo = `/ws/${testeeRepo}`;
  const args = ["run", "--rm", "-i", "--network", "host"];
  args.push(...specTesteeDockerArgs("go"));
  // implementation repos the composite path-references: the codec lives in
  // primebrick-v3-core-go, which depends on primebrick-decimal-go — the
  // replace directives in the composite go.mod reach both; GO-W05 added
  // primebrick-v3-dal-go, the derivation machine the entity testees measure.
  // Every path-dependency repo must be mounted or go fails module resolution
  // inside the container.
  for (const repo of [testeeRepo, "primebrick-v3-core-go", "primebrick-decimal-go", "primebrick-v3-dal-go"]) {
    args.push("-v", `${join(root, repo).replace(/\\/g, "/")}:/ws/${repo}:ro`);
  }
  args.push("-v", "primebrick-go-modcache:/go-modcache");
  args.push("-v", "primebrick-go-buildcache:/go-buildcache");
  args.push("-e", "GOMODCACHE=/go-modcache");
  args.push("-e", "GOCACHE=/go-buildcache");
  // env forwarding — curated, never wholesale: identical rule to the other
  // docker targets (service-coordinate suffixes only).
  const forwarded = new Map<string, string>();
  const plumbed = plumbedDatabaseUrl();
  if (plumbed) forwarded.set("DATABASE_URL", plumbed);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && /(_URL|_HOST|_PORT)$/.test(k)) forwarded.set(k, v);
  }
  for (const [k, v] of forwarded) args.push("-e", `${k}=${v}`);
  const script = `cd ${containerRepo}/harness/testees/go && go build -o /tmp/go-testee . > /tmp/go-testee-build.log 2>&1 || { cat /tmp/go-testee-build.log >&2; exit 1; }; exec /tmp/go-testee ${adapterId}`;
  args.push(image, "bash", "-c", script);
  return { cmd: "docker", args };
}

// Docker preflight — enforcement, not convenience. A missing daemon or image
// must fail LOUD with the remediation, never degrade into protocol garbage or
// silently blank matrix cells. Checked once per runner process.
let dockerPreflightDone = false;
function dockerPreflight(image: string): void {
  if (dockerPreflightDone) return;
  dockerPreflightDone = true;
  const r = spawnSync("docker", ["image", "inspect", image], { encoding: "utf8", timeout: 30_000 });
  if (r.error || r.status !== 0) {
    console.error(`python conformance requires the dev container image '${image}' — doctrine: testees run inside the container, never on host python (docs/ai/conformance-environment.md).`);
    console.error(`remediation: docker daemon running, then build the image — cd ../primebrick-us-v3/py-boilerplate && docker build -t ${image} .`);
    process.exit(1);
  }
}

// The verified artifacts pivot inside the container (CS-W01 — verified once
// empirically, then fixed here per plan §7.2). release/ is the actual
// layout of the artifacts path — never the guessed release_net10.0 shape.
function csContainerDll(containerTesteeRepo: string): string {
  return `/ws/${containerTesteeRepo}/harness/out/cs-artifacts/bin/PrimeBrick.FabricSpec.Testees/release/PrimeBrick.FabricSpec.Testees.dll`;
}

function csDockerTesteeCommand(file: string): { cmd: string; args: string[] } {
  const image = process.env.PRIMEBRICK_CS_DOCKER_IMAGE ?? "primebrick-v3-core-cs:dev";
  const adapterId = file.replace(/\\/g, "/").split("/").pop()!.replace(/\.cs$/, "");
  const root = resolve(".."); // workspace root — same cwd convention as the python target
  const rel = relative(root, resolve(file));
  if (rel.startsWith("..")) throw new Error(`docker target: testee ${file} escapes workspace root ${root}`);
  // the testee repo dir name is derived, never hardcoded: lane worktrees
  // (primebrick-v3-fabric-spec-<lane>) and the main checkout both resolve —
  // the csproj sibling reference math holds at /ws depth in both shapes.
  const testeeRepo = rel.split(sep)[0]!;
  const containerRepo = `/ws/${testeeRepo}`;
  const containerCsproj = `${containerRepo}/harness/testees/cs/PrimeBrick.FabricSpec.Testees.csproj`;
  const args = ["run", "--rm", "-i", "--network", "host"];
  args.push(...specTesteeDockerArgs("cs"));
  // read-only source mounts — the lane repo and the implementation repos the
  // composite references. nuget-cache volume mirrors the chain invocations.
  // implementation repos the composite references — additive per surface:
  // sdk-cs entered with fabric-crypto (CS-W02 MG1), same sibling doctrine.
  for (const repo of [testeeRepo, "primebrick-v3-core-cs", "primebrick-v3-sdk-cs", "primebrick-v3-dal-cs", "primebrick-decimal-cs"]) {
    args.push("-v", `${join(root, repo).replace(/\\/g, "/")}:/ws/${repo}:ro`);
  }
  // rw overlay for build artifacts only — exact mirror of the fixtures
  // overlay in the python docker target: writes land where host runs put
  // them, the source tree stays read-only.
  args.push("-v", `${join(root, testeeRepo, "harness", "out").replace(/\\/g, "/")}:${containerRepo}/harness/out:rw`);
  args.push("-v", "primebrick-nuget-cache:/nuget-cache");
  // env forwarding — curated, never wholesale: identical rule to the python
  // target (service-coordinate suffixes only, secrets never match by naming).
  const forwarded = new Map<string, string>();
  const plumbed = plumbedDatabaseUrl();
  if (plumbed) forwarded.set("DATABASE_URL", plumbed);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && /(_URL|_HOST|_PORT)$/.test(k)) forwarded.set(k, v);
  }
  for (const [k, v] of forwarded) args.push("-e", `${k}=${v}`);
  // one spawn: incremental build then exec — build failure fails the run
  // loud inside the same stream, never degrading into protocol garbage.
  // stdout is the PROTOCOL channel — build noise must never reach it: the
  // log surfaces on stderr only when the build fails, then the run dies loud.
  const script = `dotnet build ${containerCsproj} --configuration Release --artifacts-path ${containerRepo}/harness/out/cs-artifacts --nologo --verbosity quiet > /tmp/cs-testee-build.log 2>&1 || { cat /tmp/cs-testee-build.log >&2; exit 1; }; exec dotnet ${csContainerDll(testeeRepo)} ${adapterId}`;
  args.push(image, "bash", "-c", script);
  return { cmd: "docker", args };
}

// DATABASE_URL resolution shared by the host spawn env and the docker
// target — the SAME documented source in both worlds (contract §6.7).
function plumbedDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const text = readFileSync("../primebrick-dal-v3/.env", "utf8");
    const m = text.match(/DATABASE_URL\s*=\s*(\S+)/);
    if (m) return m[1]!.trim().replace(/^["']|["']$/g, "");
  } catch { /* absent env file — the testee will fail honestly */ }
  return undefined;
}

// docker target: the testee runs inside the dev image via `docker run --rm -i`
// (stdin batch protocol unchanged — the CLI forwards pipes byte-transparently).
// The workspace layout is reproduced under /ws with read-only mounts, so the
// testees' self-mounting (Path(__file__).parents[N] math) resolves identical
// without a single testee edit.
function dockerTesteeCommand(file: string): { cmd: string; args: string[] } {
  const image = process.env.PRIMEBRICK_PYTHON_DOCKER_IMAGE ?? "primebrick-py-boilerplate:dev";
  dockerPreflight(image);
  const root = resolve(".."); // same cwd convention as the .env plumbing (fabric-spec root)
  const rel = relative(root, resolve(file));
  if (rel.startsWith("..")) throw new Error(`docker target: testee ${file} escapes workspace root ${root}`);
  const containerFile = "/ws/" + rel.split(sep).join("/");
  // `--network host`: the conformance testee is a short-lived batch process,
  // never a service — host networking makes loopback mean THE HOST inside
  // the container, so the testees' hardcoded loopback defaults (NATS fixture
  // :4229, dev PG :5432) resolve byte-identically without a single rewrite
  // or testee edit. Requires Docker Desktop ≥4.29ish (verified on 29.8);
  // on Linux docker it is native. Ledgered constraint of the docker target.
  const args = ["run", "--rm", "-i", "--network", "host"];
  args.push(...specTesteeDockerArgs("py"));
  // lane-aware (CS-W01): the spec repo dir name is derived from the testee
  // path — lane worktrees (primebrick-v3-fabric-spec-<lane>) mount at their
  // own name so the computed container path actually exists inside.
  const specRepo = rel.split(sep)[0]!;
  for (const repo of [specRepo, "primebrick-v3-sdk-py", "primebrick-v3-core-py", "primebrick-v3-dal-py"]) {
    args.push("-v", `${join(root, repo).replace(/\\/g, "/")}:/ws/${repo}:ro`);
  }
  // layered rw overlay: fixture runtime artifacts (gitignored trace-*.jsonl,
  // dist/, __pycache__/) are written inside tools/fixtures on host runs too —
  // the rw shadow-mount mirrors that exact write semantics while the rest of
  // the tree stays read-only.
  args.push("-v", `${join(root, specRepo, "tools", "fixtures").replace(/\\/g, "/")}:/ws/${specRepo}/tools/fixtures:rw`);
  // env forwarding — curated, never wholesale: only service-coordinate keys
  // (suffix _URL/_HOST/_PORT — secrets are _KEY/_TOKEN/_SECRET shaped and
  // never match by naming) cross the boundary. Wholesale forwarding would
  // either hit command-length limits or (via --env-file) write host secrets
  // to disk — both rejected. Keys outside the rule simply don't exist
  // inside; a testee needing more fails honestly and the rule grows
  // deliberately.
  const forwarded = new Map<string, string>();
  const plumbed = plumbedDatabaseUrl();
  if (plumbed) forwarded.set("DATABASE_URL", plumbed);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && /(_URL|_HOST|_PORT)$/.test(k)) forwarded.set(k, v);
  }
  for (const [k, v] of forwarded) args.push("-e", `${k}=${v}`);
  args.push(image, "python", containerFile);
  return { cmd: "docker", args };
}

// DATABASE_URL plumbing for behavioral-on-real-DB surfaces (WP6 decision of
// record): python testees read os.environ, never parse .env files. The runner
// reads the SAME documented source the TS fixture uses (primebrick-dal-v3/.env
// — the extraction env is contract, golden-format §6.7 invariant 1) and passes
// it to python subprocesses only. Never logged, never part of outcomes.
function pythonSubprocessEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (!env.DATABASE_URL) {
    const plumbed = plumbedDatabaseUrl();
    if (plumbed) env.DATABASE_URL = plumbed;
  }
  return env;
}

async function drive(requests: { id: string; op: string; input: unknown }[]): Promise<Map<string, Response>> {
  const { cmd, args } = testeeCommand(testeeFile);
  const proc = spawn(cmd, args, { stdio: ["pipe", "pipe", "inherit"], env: cmd === "bun" || cmd === "dotnet" || cmd === "docker" ? process.env : pythonSubprocessEnv() });
  const responses = new Map<string, Response>();
  let buffer = "";
  proc.stdout!.setEncoding("utf8");
  proc.stdout!.on("data", (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      const resp = JSON.parse(line) as Response;
      responses.set(resp.id, resp);
    }
  });
  for (const req of requests) proc.stdin!.write(JSON.stringify(req) + "\n");
  proc.stdin!.end();
  await new Promise<void>((resolve) => proc.on("close", () => resolve()));
  return responses;
}

// ── compare ───────────────────────────────────────────────────────────────
interface Verdict { id: string; verdict: "pass" | "fail"; detail?: string }
const cases: Verdict[] = [];

function markerOf(errorPrefix: string): string | null {
  const idx = errorPrefix.indexOf("ext-json:");
  return idx >= 0 ? errorPrefix.slice(idx) : null;
}

// ── fabric-crypto surface driver (additive — ext-json path below unchanged) ──
if (golden.surface === "fabric-crypto") {
  interface CryptoGolden {
    key_derivation: { id: string; partA: string; partB: string; generation: number; key_hex: string }[];
    seal_fixed_iv: { id: string; key_hex: string; iv_hex: string; generation: number; plaintext: string; wire: string }[];
    neg: { id: string; wire: string; keys: Record<string, string>; error: string }[];
  }
  const cg = golden as unknown as CryptoGolden;
  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of cg.key_derivation)
    requests.push({ id: c.id, op: "derive", input: { partA: c.partA, partB: c.partB, generation: c.generation } });
  for (const c of cg.seal_fixed_iv) {
    requests.push({ id: c.id, op: "seal", input: { key_hex: c.key_hex, iv_hex: c.iv_hex, generation: c.generation, plaintext: c.plaintext } });
    requests.push({ id: "open/" + c.id.replace("/", "-"), op: "open", input: { wire: c.wire, keys: { [String(c.generation)]: c.key_hex } } });
  }
  for (const c of cg.neg)
    requests.push({ id: c.id, op: "open", input: { wire: c.wire, keys: c.keys } });

  const responses = await drive(requests);
  const outOf = (id: string) => responses.get(id);

  for (const c of cg.key_derivation) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on derive: ${r.error}` }); continue; }
    const hex = (r.output as unknown as { v: string }).v;
    if (hex === c.key_hex) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `key mismatch — expected ${c.key_hex} got ${hex}` });
  }
  for (const c of cg.seal_fixed_iv) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on seal: ${r.error}` }); continue; }
    const wire = (r.output as unknown as { v: string }).v;
    if (wire === c.wire) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `wire mismatch — expected ${JSON.stringify(c.wire).slice(0, 120)} got ${JSON.stringify(wire).slice(0, 120)}` });
    // round-trip: open the same wire with its own key, expect the exact plaintext back
    const oid = "open/" + c.id.replace("/", "-");
    const or = outOf(oid);
    if (!or) { cases.push({ id: oid, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!or.ok) { cases.push({ id: oid, verdict: "fail", detail: `testee errored on open: ${or.error}` }); continue; }
    const pt = (or.output as unknown as { v: string }).v;
    if (pt === c.plaintext) cases.push({ id: oid, verdict: "pass" });
    else cases.push({ id: oid, verdict: "fail", detail: `plaintext mismatch — expected ${JSON.stringify(c.plaintext).slice(0, 120)} got ${JSON.stringify(pt).slice(0, 120)}` });
  }
  for (const c of cg.neg) {
    const r = outOf(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: "expected rejection but open SUCCEEDED — integrity validation absent" }); continue; }
    if ((r.error ?? "").includes(c.error)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error code mismatch — expected ${c.error} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}


// ── signature-ed25519 surface driver (additive — arch-module-certification
// wave 1: the platform signature primitive contract). Ops: derive-public /
// sign / verify / fingerprint, hex transport. Comparison byte-exact for
// outputs; verify-ok expects boolean true, verify-reject expects boolean
// false — an ERROR response on a reject case is a conformance failure (the
// contract: mismatch is false, never an exception); neg expects the
// contractual error code as substring. ──
if (golden.surface === "signature-ed25519") {
  interface SigGolden {
    derive_public: { id: string; seed_hex: string; pub_hex: string }[];
    sign: { id: string; seed_hex: string; message_hex: string; sig_hex: string }[];
    verify_ok: { id: string; pub_hex: string; message_hex: string; sig_hex: string }[];
    verify_reject: { id: string; pub_hex: string; message_hex: string; sig_hex: string }[];
    fingerprint: { id: string; pub_hex: string; fingerprint_hex: string }[];
    neg: { id: string; op: string; input: Record<string, string>; error: string }[];
  }
  const sg = golden as unknown as SigGolden;
  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of sg.derive_public)
    requests.push({ id: c.id, op: "derive-public", input: { seed_hex: c.seed_hex } });
  for (const c of sg.sign)
    requests.push({ id: c.id, op: "sign", input: { seed_hex: c.seed_hex, message_hex: c.message_hex } });
  for (const c of [...sg.verify_ok, ...sg.verify_reject])
    requests.push({ id: c.id, op: "verify", input: { pub_hex: c.pub_hex, message_hex: c.message_hex, sig_hex: c.sig_hex } });
  for (const c of sg.fingerprint)
    requests.push({ id: c.id, op: "fingerprint", input: { pub_hex: c.pub_hex } });
  for (const c of sg.neg)
    requests.push({ id: c.id, op: c.op, input: c.input });

  const responses = await drive(requests);
  const cases: Verdict[] = [];

  const hexOut = (id: string, expected: string, what: string) => {
    const r = responses.get(id);
    if (!r) { cases.push({ id, verdict: "fail", detail: "no response from testee" }); return; }
    if (!r.ok) { cases.push({ id, verdict: "fail", detail: `testee errored on ${what}: ${r.error}` }); return; }
    const got = (r.output as unknown as { v: string }).v;
    if (got === expected) cases.push({ id, verdict: "pass" });
    else cases.push({ id, verdict: "fail", detail: `${what} mismatch — expected ${expected.slice(0, 80)} got ${String(got).slice(0, 80)}` });
  };

  for (const c of sg.derive_public) hexOut(c.id, c.pub_hex, "pub");
  for (const c of sg.sign) hexOut(c.id, c.sig_hex, "sig");
  for (const c of sg.fingerprint) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on fingerprint: ${r.error}` }); continue; }
    const got = (r.output as unknown as { v: string }).v;
    if (got === c.fingerprint_hex) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `fingerprint mismatch — expected ${c.fingerprint_hex} got ${got}` });
  }
  const verifyCase = (c: { id: string; pub_hex: string; message_hex: string; sig_hex: string }, expected: boolean) => {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); return; }
    if (!r.ok) {
      // an error response on a verify case violates the core semantics —
      // mismatch is boolean, NEVER an exception. Hardest on reject cases.
      cases.push({ id: c.id, verdict: "fail", detail: `testee ERRORED on verify where boolean ${expected} was contractual: ${r.error}` });
      return;
    }
    const got = (r.output as unknown as { v: unknown }).v;
    if (got === expected) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `verify outcome mismatch — expected ${expected} got ${got}` });
  };
  for (const c of sg.verify_ok) verifyCase(c, true);
  for (const c of sg.verify_reject) verifyCase(c, false);
  for (const c of sg.neg) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: "expected rejection but operation SUCCEEDED — malformed input accepted" }); continue; }
    if ((r.error ?? "").includes(c.error)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error code mismatch — expected ${c.error} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}


// ── canonical-json surface driver (additive — arch-module-certification
// wave-4 closeout: the canonical serialization every signature is computed
// over). One op: canonicalize. Input tree carries typed tags for bigint and
// float leaves; comparison byte-exact on the canonical string. ──
if (golden.surface === "canonical-json") {
  interface CjGolden {
    cases: { id: string; input: unknown; canonical: string }[];
  }
  const cg = golden as unknown as CjGolden;
  const requests = cg.cases.map((c) => ({ id: c.id, op: "canonicalize", input: { value: c.input } }));
  const responses = await drive(requests);

  const cases: { id: string; verdict: string; detail?: string }[] = [];
  for (const c of cg.cases) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored: ${r.error}` }); continue; }
    const got = (r.output as { v?: unknown })?.v;
    if (got === c.canonical) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({
      id: c.id, verdict: "fail",
      detail: `canonical mismatch — expected ${JSON.stringify(c.canonical).slice(0, 200)} got ${JSON.stringify(got ?? null).slice(0, 200)}`,
    });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── brick-certification surface driver (additive — arch-module-certification
// wave-4 closeout: the enrollment + payload-proof algebra). One op per
// family; byte-exact comparison for signatures/hashes/envelopes, boolean
// verdicts for verify families — an error on a verify case is a conformance
// failure (mismatch is boolean false, never an exception). ──
if (golden.surface === "brick-certification") {
  interface BcGolden {
    keypair_spki: { id: string; seed_hex: string; pub_raw_hex: string; spki_base64: string }[];
    artifact_hash: { id: string; manifest: unknown; artifact_hash: string }[];
    manifest_verify: { id: string; manifest: unknown; expect: boolean }[];
    pop_sign: { id: string; unsigned_request: unknown; seed_hex: string; pop_signature: string }[];
    pop_verify: { id: string; request: unknown; expect: boolean }[];
    cert_sign: { id: string; unsigned_cert: unknown; kms_seed_hex: string; signature: string }[];
    cert_verify: { id: string; certificate: unknown; kms_pub_hex: string; expect: boolean }[];
    payload_proof_sign: { id: string; payload: unknown; seed_hex: string; payload_signature: string }[];
    payload_proof_verify: { id: string; payload: unknown; certificate: unknown; payload_signature: string; expect: boolean }[];
  }
  const bg = golden as unknown as BcGolden;
  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of bg.keypair_spki) requests.push({ id: c.id, op: "keypair-spki", input: { seed_hex: c.seed_hex } });
  for (const c of bg.artifact_hash) requests.push({ id: c.id, op: "artifact-hash", input: { manifest: c.manifest } });
  for (const c of bg.manifest_verify) requests.push({ id: c.id, op: "manifest-verify", input: { manifest: c.manifest } });
  for (const c of bg.pop_sign) requests.push({ id: c.id, op: "pop-sign", input: { unsigned_request: c.unsigned_request, seed_hex: c.seed_hex } });
  for (const c of bg.pop_verify) requests.push({ id: c.id, op: "pop-verify", input: { request: c.request } });
  for (const c of bg.cert_sign) requests.push({ id: c.id, op: "cert-sign", input: { unsigned_cert: c.unsigned_cert, kms_seed_hex: c.kms_seed_hex } });
  for (const c of bg.cert_verify) requests.push({ id: c.id, op: "cert-verify", input: { certificate: c.certificate, kms_pub_hex: c.kms_pub_hex } });
  for (const c of bg.payload_proof_sign) requests.push({ id: c.id, op: "payload-proof-sign", input: { payload: c.payload, seed_hex: c.seed_hex } });
  for (const c of bg.payload_proof_verify) requests.push({ id: c.id, op: "payload-proof-verify", input: { payload: c.payload, certificate: c.certificate, payload_signature: c.payload_signature } });

  const responses = await drive(requests);
  const cases: { id: string; verdict: string; detail?: string }[] = [];

  const exact = (id: string, got: unknown, expected: unknown, what: string) => {
    if (got === expected) cases.push({ id, verdict: "pass" });
    else cases.push({ id, verdict: "fail", detail: `${what} mismatch — expected ${JSON.stringify(expected)?.slice(0, 160)} got ${JSON.stringify(got ?? null)?.slice(0, 160)}` });
  };
  const respond = (id: string): { ok: boolean; v?: unknown } | null => {
    const r = responses.get(id);
    if (!r) { cases.push({ id, verdict: "fail", detail: "no response from testee" }); return null; }
    if (!r.ok) { cases.push({ id, verdict: "fail", detail: `testee errored: ${r.error}` }); return null; }
    return { ok: true, v: (r.output as { v?: unknown })?.v };
  };

  for (const c of bg.keypair_spki) {
    const r = respond(c.id);
    if (!r) continue;
    const out = r.v as { pub_raw_hex?: string; spki_base64?: string } | undefined;
    if (out?.pub_raw_hex === c.pub_raw_hex && out?.spki_base64 === c.spki_base64) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `keypair-spki mismatch — got ${JSON.stringify(out ?? null)?.slice(0, 160)}` });
  }
  for (const c of bg.artifact_hash) { const r = respond(c.id); if (r) exact(c.id, r.v, c.artifact_hash, "artifact-hash"); }
  for (const c of bg.manifest_verify) { const r = respond(c.id); if (r) exact(c.id, r.v, c.expect, "manifest-verify verdict"); }
  for (const c of bg.pop_sign) { const r = respond(c.id); if (r) exact(c.id, r.v, c.pop_signature, "pop signature"); }
  for (const c of bg.pop_verify) { const r = respond(c.id); if (r) exact(c.id, r.v, c.expect, "pop-verify verdict"); }
  for (const c of bg.cert_sign) { const r = respond(c.id); if (r) exact(c.id, r.v, c.signature, "cert signature"); }
  for (const c of bg.cert_verify) { const r = respond(c.id); if (r) exact(c.id, r.v, c.expect, "cert-verify verdict"); }
  for (const c of bg.payload_proof_sign) { const r = respond(c.id); if (r) exact(c.id, r.v, c.payload_signature, "payload proof signature"); }
  for (const c of bg.payload_proof_verify) { const r = respond(c.id); if (r) exact(c.id, r.v, c.expect, "payload-proof-verify verdict"); }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── field-value-validation surface driver (additive — W-VALID.1: the entity
// field-value validation parity surface). Cases carry the language-neutral
// input {meta, entity(tagged), partial, existing?(tagged)} verbatim; the
// testee materializes tagged descriptors into native values, feeds its REAL
// check_entity_fields port, reports the issues array. Comparison is
// deep-equal order-sensitive on the full outcome — issue order is column
// declaration order, contract. ──
if (golden.surface === "field-value-validation") {
  interface FvGolden {
    cases: { id: string; input: Record<string, unknown>; outcome: unknown }[];
  }
  const fg = golden as unknown as FvGolden;

  const requests = fg.cases.map((c) => ({ id: c.id, op: "validate", input: c.input }));
  const responses = await drive(requests);

  const cases: { id: string; verdict: string; detail?: string }[] = [];
  for (const c of fg.cases) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored: ${r.error}` }); continue; }
    const v = (r.output as { v?: unknown })?.v;
    if (v && typeof v === "object" && "__testee_import_error__" in (v as object)) {
      cases.push({ id: c.id, verdict: "fail", detail: `testee import error: ${(v as never)["__testee_import_error__"]}` });
      continue;
    }
    if (deepEqual(v, c.outcome)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({
      id: c.id, verdict: "fail",
      detail: `outcome drift — expected ${JSON.stringify(c.outcome).slice(0, 200)} got ${JSON.stringify(v ?? null).slice(0, 200)}`,
    });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── dal-error-mapping surface driver (additive — W-ERR.1: the RFC 7807
// error-mapping parity surface). One family: cases carry data-shaped error
// facts + frozen outcomes; the testee materializes structural errors in its
// own language, feeds its REAL mapper port, reports the outcome. Comparison
// is deep-equal order-sensitive on the full {status, body} — key order in
// the RFC 7807 body is wire contract. Null outcomes are the unmapped
// negative family (parity-documented: FLE_SECURED_QUERY included). ──
if (golden.surface === "dal-error-mapping") {
  interface MapGolden {
    cases: { id: string; input: Record<string, unknown>; outcome: unknown }[];
  }
  const mg = golden as unknown as MapGolden;
  const INSTANCE = "/api/v1/entities/test_item";

  const requests = mg.cases.map((c) => ({
    id: c.id,
    op: "map",
    input: { error: c.input, instance: INSTANCE },
  }));
  const responses = await drive(requests);

  const cases: { id: string; verdict: string; detail?: string }[] = [];
  for (const c of mg.cases) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored: ${r.error}` }); continue; }
    const v = (r.output as { v?: unknown })?.v;
    if (v && typeof v === "object" && "__testee_import_error__" in (v as object)) {
      cases.push({ id: c.id, verdict: "fail", detail: `testee import error: ${(v as never)["__testee_import_error__"]}` });
      continue;
    }
    if (deepEqual(v, c.outcome)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({
      id: c.id, verdict: "fail",
      detail: `outcome drift — expected ${JSON.stringify(c.outcome).slice(0, 200)} got ${JSON.stringify(v ?? null).slice(0, 200)}`,
    });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── fle-crypto surface driver (additive — W-FLE.1: field-level encryption
// envelope parity). Three families: open_frozen (byte-exact interop on REAL
// reference outputs frozen at extraction), seal_interop (the testee seals,
// the harness itself judges with the REAL TS openFieldValue as oracle —
// cross-language condemnation lives here, never in the testee), neg (error
// class parity on tampered/transplanted/malformed inputs). ──
if (golden.surface === "fle-crypto") {
  interface FleGolden {
    open_frozen: { id: string; key_hex: string; subject: string; plaintext: string; wire: string }[];
    seal_interop: { id: string; key_hex: string; subject: string; plaintext: string }[];
    neg: { id: string; op: string; key_hex: string; wire?: string; subject?: string; plaintext?: string; error: string }[];
  }
  const fg = golden as unknown as FleGolden;
  const FLE_GRAMMAR_RE = /^enc:v1:([^:]+):([A-Za-z0-9_-]+=*)$/;

  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of fg.open_frozen)
    requests.push({ id: c.id, op: "open", input: { key_hex: c.key_hex, wire: c.wire } });
  for (const c of fg.seal_interop)
    requests.push({ id: c.id, op: "seal", input: { key_hex: c.key_hex, subject: c.subject, plaintext: c.plaintext } });
  for (const c of fg.neg)
    requests.push({
      id: c.id, op: c.op,
      input: c.op === "seal"
        ? { key_hex: c.key_hex, subject: c.subject, plaintext: c.plaintext }
        : { key_hex: c.key_hex, wire: c.wire },
    });

  const responses = await drive(requests);

  function emitAndExit(): never {
    const passC = cases.filter((c) => c.verdict === "pass").length;
    const failC = cases.filter((c) => c.verdict === "fail").length;
    const report = {
      harness: "primebrick-fabric conformance harness v0",
      surface: golden.surface,
      testee: testeeFile,
      started_at: new Date().toISOString(),
      totals: { pass: passC, fail: failC },
      cases,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
    console.log(`surface=${golden.surface} testee=${testeeFile}`);
    console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
    for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
    console.log(`report: ${outPath}`);
    process.exit(failC === 0 ? 0 : 1);
  }

  for (const c of fg.open_frozen) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on open: ${r.error}` }); continue; }
    const pt = (r.output as unknown as { v: string }).v;
    if (pt === c.plaintext) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `plaintext mismatch — expected ${JSON.stringify(c.plaintext).slice(0, 120)} got ${JSON.stringify(pt).slice(0, 120)}` });
  }
  for (const c of fg.seal_interop) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on seal: ${r.error}` }); continue; }
    const wire = (r.output as unknown as { v: string }).v;
    // structural judgment — the output must BE the frozen grammar.
    if (typeof wire !== "string" || !FLE_GRAMMAR_RE.test(wire)) {
      cases.push({ id: c.id, verdict: "fail", detail: `seal output violates the frozen enc:v1 grammar: ${JSON.stringify(String(wire)).slice(0, 120)}` });
      continue;
    }
    // subject binding — the envelope must carry the exact subject.
    const embeddedSubject = FLE_GRAMMAR_RE.exec(wire)![1];
    if (embeddedSubject !== c.subject) {
      cases.push({ id: c.id, verdict: "fail", detail: `envelope subject mismatch — expected ${c.subject} got ${embeddedSubject}` });
      continue;
    }
    // THE interop judgment: the REAL TS implementation must open the
    // testee's output to the exact plaintext. A ciphertext only the testee
    // itself can read is a dialect, not conformance.
    try {
      const dek = new Uint8Array(Buffer.from(c.key_hex, "hex"));
      const opened = fleOracleOpen(dek, wire);
      if (opened === c.plaintext) cases.push({ id: c.id, verdict: "pass" });
      else cases.push({ id: c.id, verdict: "fail", detail: `interop plaintext mismatch — reference opened ${JSON.stringify(opened).slice(0, 120)} expected ${JSON.stringify(c.plaintext).slice(0, 120)}` });
    } catch (err) {
      cases.push({ id: c.id, verdict: "fail", detail: `reference implementation CANNOT OPEN the testee ciphertext — not interoperable: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  for (const c of fg.neg) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `expected rejection but ${c.op} SUCCEEDED — validation absent` }); continue; }
    if ((r.error ?? "").includes(c.error)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error class mismatch — expected ${c.error} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }
  emitAndExit();
}


// ── fle-mesh-crypto surface driver (additive — W-FLE.2: mesh custody crypto
// parity). Same oracle doctrine as fle-crypto: the harness itself holds the
// REAL TS InternalKmsProvider and judges whether python-wrapped blobs open —
// plus frozen reference artifacts byte-exact, the window codec contract, and
// the fail-closed negative family (F11.3 unsealed-wrap refusal included). ──
if (golden.surface === "fle-mesh-crypto") {
  interface FleMeshGolden {
    unwrap_frozen: { id: string; roots: Record<string, string>; sealed: boolean; wrapped: string; plaintext_hex: string }[];
    wrap_interop: { id: string; roots: Record<string, string>; plaintext_hex: string }[];
    window_codec: { id: string; wire: string; expect: { current_generation: number; roots: Record<string, string> } }[];
    neg: { id: string; op: string; roots: Record<string, string>; sealed: boolean; wrapped?: string; plaintext_hex?: string; error: string }[];
  }
  const mg = golden as unknown as FleMeshGolden;

  function oracleProvider(roots: Record<string, string>): InternalKmsProvider {
    const store = new RedisMeshRootStore();
    for (const [gen, hex] of Object.entries(roots)) store.adoptRoot(Number(gen), Buffer.from(hex, "hex"));
    store.markAnchorSealed();
    return new InternalKmsProvider(store);
  }

  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of mg.unwrap_frozen)
    requests.push({ id: c.id, op: "unwrap", input: { roots: c.roots, sealed: c.sealed, wrapped: c.wrapped } });
  for (const c of mg.wrap_interop)
    requests.push({ id: c.id, op: "wrap", input: { roots: c.roots, sealed: true, plaintext_hex: c.plaintext_hex } });
  for (const c of mg.window_codec)
    requests.push({ id: c.id, op: "decode_window", input: { wire: c.wire } });
  for (const c of mg.neg)
    requests.push({
      id: c.id, op: c.op,
      input: c.op === "wrap"
        ? { roots: c.roots, sealed: c.sealed, plaintext_hex: c.plaintext_hex }
        : { roots: c.roots, sealed: c.sealed, wrapped: c.wrapped },
    });

  const responses = await drive(requests);

  function emitMeshAndExit(): never {
    const passC = cases.filter((c) => c.verdict === "pass").length;
    const failC = cases.filter((c) => c.verdict === "fail").length;
    const report = {
      harness: "primebrick-fabric conformance harness v0",
      surface: golden.surface,
      testee: testeeFile,
      started_at: new Date().toISOString(),
      totals: { pass: passC, fail: failC },
      cases,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
    console.log(`surface=${golden.surface} testee=${testeeFile}`);
    console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
    for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
    console.log(`report: ${outPath}`);
    process.exit(failC === 0 ? 0 : 1);
  }

  for (const c of mg.unwrap_frozen) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on unwrap: ${r.error}` }); continue; }
    const hex = (r.output as unknown as { v: string }).v;
    if (hex === c.plaintext_hex) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `plaintext mismatch — expected ${c.plaintext_hex.slice(0, 80)} got ${String(hex).slice(0, 80)}` });
  }
  for (const c of mg.wrap_interop) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on wrap: ${r.error}` }); continue; }
    const blob = (r.output as unknown as { v: string }).v;
    // structural judgment — frozen grammar wrapped:v1:<gen>:<payload>
    if (typeof blob !== "string" || !/^wrapped:v1:\d+:([A-Za-z0-9_-]+=*)$/.test(blob)) {
      cases.push({ id: c.id, verdict: "fail", detail: `wrap output violates the frozen wrapped:v1 grammar: ${JSON.stringify(String(blob)).slice(0, 120)}` });
      continue;
    }
    // generation binding — the blob must carry the CURRENT (highest) generation
    const blobGen = Number(/^wrapped:v1:(\d+):/.exec(blob)![1]);
    const expectedGen = Math.max(...Object.keys(c.roots).map(Number));
    if (blobGen !== expectedGen) {
      cases.push({ id: c.id, verdict: "fail", detail: `blob generation mismatch — expected current ${expectedGen} got ${blobGen}` });
      continue;
    }
    // THE interop judgment: the REAL TS provider must unwrap the testee blob
    try {
      const opened = await oracleProvider(c.roots).unwrap(blob);
      const hex = Buffer.from(opened).toString("hex");
      if (hex === c.plaintext_hex) cases.push({ id: c.id, verdict: "pass" });
      else cases.push({ id: c.id, verdict: "fail", detail: `interop plaintext mismatch — reference unwrapped ${hex.slice(0, 80)} expected ${c.plaintext_hex.slice(0, 80)}` });
    } catch (err) {
      cases.push({ id: c.id, verdict: "fail", detail: `reference implementation CANNOT UNWRAP the testee blob — not interoperable: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  for (const c of mg.window_codec) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on decode_window: ${r.error}` }); continue; }
    const decoded = JSON.parse((r.output as unknown as { v: string }).v) as { current_generation: number; roots: Record<string, string> };
    const want = c.expect;
    const rootsMatch = JSON.stringify(Object.keys(decoded.roots).sort()) === JSON.stringify(Object.keys(want.roots).sort())
      && Object.entries(want.roots).every(([g, hex]) => decoded.roots[g] === hex);
    if (decoded.current_generation === want.current_generation && rootsMatch) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `window mismatch — expected gen ${want.current_generation} roots [${Object.keys(want.roots).sort().join(",")}] got gen ${decoded.current_generation} roots [${Object.keys(decoded.roots).sort().join(",")}]` });
  }
  for (const c of mg.neg) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `expected rejection but ${c.op} SUCCEEDED — fail-closed absent` }); continue; }
    if ((r.error ?? "").includes(c.error)) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error class mismatch — expected ${c.error} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }
  emitMeshAndExit();
}


// ── entity-meta surface driver (additive — byte-comparison of the served object) ──
if (golden.surface === "entity-meta") {
  const mg = golden as unknown as { entity: string; meta: unknown };
  const caseId = "meta/" + mg.entity;
  const requests = [{ id: caseId, op: "meta-serve", input: { entity: mg.entity } }];
  const responses = await drive(requests);
  const r = responses.get(caseId);
  if (!r) {
    cases.push({ id: caseId, verdict: "fail", detail: "no response from testee" });
  } else if (!r.ok) {
    cases.push({ id: caseId, verdict: "fail", detail: `testee errored on meta-serve: ${r.error}` });
  } else {
    const out = r.output as unknown as { k: string; v: unknown };
    if (!out || out.k !== "entity-meta") {
      cases.push({ id: caseId, verdict: "fail", detail: "output is not an entity-meta object" });
    } else if (!deepEqual(out.v, mg.meta)) {
      // locate the first drifted key path for honest evidence
      const drift = (a: unknown, b: unknown, path: string): string | null => {
        if (typeof a !== typeof b) return path + " (type drift)";
        if (a === null || b === null || typeof a !== "object") {
          return a === b ? null : `${path} (expected ${JSON.stringify(b)} got ${JSON.stringify(a)})`;
        }
        if (Array.isArray(a) || Array.isArray(b)) {
          if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return `${path} (array length ${Array.isArray(a) ? a.length : "?"} vs ${Array.isArray(b) ? b.length : "?"})`;
          }
          for (let i = 0; i < a.length; i++) {
            const d = drift(a[i], b[i], `${path}[${i}]`);
            if (d) return d;
          }
          return null;
        }
        const ka = Object.keys(a as object);
        const kb = Object.keys(b as object);
        if (ka.length !== kb.length) return `${path} (key count ${ka.length} vs ${kb.length})`;
        for (let i = 0; i < ka.length; i++) {
          if (ka[i] !== kb[i]) return `${path} (key order drift at ${ka[i]} vs ${kb[i]})`;
        }
        for (const k of ka) {
          const d = drift((a as never)[k], (b as never)[k], path ? `${path}.${k}` : k);
          if (d) return d;
        }
        return null;
      };
      cases.push({ id: caseId, verdict: "fail", detail: "meta byte-drift at " + (drift(out.v, mg.meta, "") ?? "unknown") });
    } else {
      cases.push({ id: caseId, verdict: "pass" });
    }
  }
  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── type-mapping surface driver (contract completion WP5 — the surface had
//    vectors but no measurement; this driver measures reference and ports) ──
if (golden.surface === "type-mapping") {
  interface TMCase {
    id: string; pg_type?: string; oid?: number | null; wire?: string;
    input?: unknown; expect?: unknown; error_prefix?: string; tz?: string;
  }
  const tg = golden as unknown as {
    driver: TMCase[]; hydrate: TMCase[]; param: TMCase[]; wire: TMCase[]; neg: TMCase[];
  };
  const positives: { c: TMCase; input: unknown }[] = [];
  for (const c of tg.driver)
    positives.push({ c, input: { section: "driver", pg_type: c.pg_type, oid: c.oid ?? null, wire: c.wire, tz: c.tz ?? null } });
  for (const c of tg.hydrate)
    positives.push({ c, input: { section: "hydrate", pg_type: c.pg_type, input: c.input } });
  for (const c of tg.param)
    positives.push({ c, input: { section: "param", pg_type: c.pg_type, input: c.input } });
  for (const c of tg.wire)
    positives.push({ c, input: { section: "wire", input: c.input } });
  const requests = [
    ...positives.map(({ c, input }) => ({ id: c.id, op: "type-map", input })),
    ...tg.neg.map((c) => ({ id: c.id, op: "type-map", input: { section: "neg", input: c.input } })),
  ];
  const responses = await drive(requests);
  const emitTypeMappingReport = () => {
    const passC = cases.filter((c) => c.verdict === "pass").length;
    const failC = cases.filter((c) => c.verdict === "fail").length;
    const report = {
      harness: "primebrick-fabric conformance harness v0",
      surface: golden.surface,
      testee: testeeFile,
      started_at: new Date().toISOString(),
      totals: { pass: passC, fail: failC },
      cases,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
    console.log(`surface=${golden.surface} testee=${testeeFile}`);
    console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
    for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
    console.log(`report: ${outPath}`);
    process.exit(failC === 0 ? 0 : 1);
  };
  for (const { c } of positives) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on type-map: ${r.error}` }); continue; }
    const out = r.output as unknown as { k: string; v: unknown };
    if (!out || out.k !== "type-value") {
      cases.push({ id: c.id, verdict: "fail", detail: `output is not a type-value (got ${out?.k ?? "none"})` });
      continue;
    }
    if (!deepEqual(out.v, c.expect)) {
      cases.push({
        id: c.id, verdict: "fail",
        detail: `value drift: expected ${JSON.stringify(c.expect).slice(0, 120)} got ${JSON.stringify(out.v).slice(0, 120)}`,
      });
      continue;
    }
    cases.push({ id: c.id, verdict: "pass" });
  }
  for (const c of tg.neg) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on type-map: ${r.error}` }); continue; }
    const out = r.output as unknown as { k: string; v: unknown };
    if (out?.k !== "type-error") {
      cases.push({ id: c.id, verdict: "fail", detail: "expected rejection — the input was accepted" });
      continue;
    }
    const actual = String(out.v).slice(0, 60);
    if (actual === c.error_prefix) cases.push({ id: c.id, verdict: "pass" });
    else cases.push({ id: c.id, verdict: "fail", detail: `error drift: expected prefix ${JSON.stringify(c.error_prefix)} got ${JSON.stringify(actual)}` });
  }
  emitTypeMappingReport();
}

// ── http-crud surface driver (additive — wire-comparison per case) ──
if (golden.surface === "http-crud") {
  interface HttpGoldenCase {
    id: string;
    input: { method: string; path: string; user: string; body?: unknown; store?: string };
    response: { status: number; body: unknown };
  }
  const hg = golden as unknown as { cases: HttpGoldenCase[] };
  const requests = hg.cases.map((c) => ({ id: c.id, op: "http-serve", input: c.input }));
  const responses = await drive(requests);
  for (const c of hg.cases) {
    const r = responses.get(c.id);
    if (!r) {
      cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" });
      continue;
    }
    if (!r.ok) {
      cases.push({ id: c.id, verdict: "fail", detail: `testee errored on http-serve: ${r.error}` });
      continue;
    }
    const out = r.output as unknown as { k: string; v: { status: number; body: unknown } };
    if (!out || out.k !== "http-response") {
      cases.push({ id: c.id, verdict: "fail", detail: "output is not an http-response object" });
      continue;
    }
    if (out.v.status !== c.response.status) {
      cases.push({ id: c.id, verdict: "fail", detail: `status drift: expected ${c.response.status} got ${out.v.status}` });
      continue;
    }
    if (!deepEqual(out.v.body, c.response.body)) {
      const exp = JSON.stringify(c.response.body);
      const got = JSON.stringify(out.v.body);
      let i = 0;
      while (i < Math.min(exp.length, got.length) && exp[i] === got[i]) i++;
      cases.push({
        id: c.id,
        verdict: "fail",
        detail: `body drift at char ${i}: expected …${exp.slice(Math.max(0, i - 20), i + 60)}… got …${got.slice(Math.max(0, i - 20), i + 60)}…`,
      });
      continue;
    }
    cases.push({ id: c.id, verdict: "pass" });
  }
  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── migration-outcomes surface driver (additive — stateful scenario replay) ──
if (golden.surface === "migration-outcomes") {
  interface MigGoldenCase {
    id: string;
    input: { scenario: unknown };
    outcome: unknown;
  }
  const mg = golden as unknown as { cases: MigGoldenCase[] };
  // one scenario at a time, IN ORDER — scenarios are stateful on the shared
  // dev-machine PG and must never interleave. The batch protocol still holds:
  // requests are sent together, the testee processes them sequentially.
  const requests = mg.cases.map((c) => ({ id: c.id, op: "migrations-run", input: c.input }));
  const responses = await drive(requests);
  for (const c of mg.cases) {
    const r = responses.get(c.id);
    if (!r) {
      cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" });
      continue;
    }
    if (!r.ok) {
      cases.push({ id: c.id, verdict: "fail", detail: `testee errored on migrations-run: ${r.error}` });
      continue;
    }
    const out = r.output as unknown as { k: string; v: unknown };
    if (!out || out.k !== "migration-outcome") {
      cases.push({ id: c.id, verdict: "fail", detail: "output is not a migration-outcome object" });
      continue;
    }
    // the §6.7 mask rule lives runner-side: the testee reports raw engine
    // messages, the runner masks the volatile db-meta tmp path before the
    // byte-level comparison — the testee never normalizes, never judges.
    const masked = maskMigVolatileDeep(out.v);
    if (!deepEqual(masked, c.outcome)) {
      const exp = JSON.stringify(c.outcome);
      const got = JSON.stringify(masked);
      let i = 0;
      while (i < Math.min(exp.length, got.length) && exp[i] === got[i]) i++;
      cases.push({
        id: c.id,
        verdict: "fail",
        detail: `outcome drift at char ${i}: expected …${exp.slice(Math.max(0, i - 30), i + 90)}… got …${got.slice(Math.max(0, i - 30), i + 90)}…`,
      });
      continue;
    }
    cases.push({ id: c.id, verdict: "pass" });
  }
  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── engine-specific error identity is NOT contractual (W-CACHE.1 amendment,
//    py-lane ledger arch-polyglot-python-microservices.md). Ratified precedent:
//    the neg semantics already exclude the engine exception-class prefix
//    (header comment above). cache-runtime is the first surface where
//    runtime-infrastructure error text enters the outcome: the cache-down
//    warns freeze node-redis's "Error: The client is closed", which no other
//    runtime can ever emit — redis-py raises "Error 111 connecting to …".
//    The behavior contract stays byte-exact (channel, warn count, prefix
//    shape, entity, uuid); only the engine error tail after the final
//    separator normalizes — on BOTH sides, so the reference measurement is
//    trivially unaffected (identical text normalizes identical). Frozen
//    goldens are never touched; extraction is unchanged. ──────────────────
const ENGINE_WARN_RE = /^(\[cache\] [a-z-]+ failed for [^:]+): .*$/;
function normalizeEngineWarnErrorsDeep(value: unknown): unknown {
  if (typeof value === "string") {
    const m = value.match(ENGINE_WARN_RE);
    return m ? `${m[1]}: <engine-error>` : value;
  }
  if (Array.isArray(value)) return value.map(normalizeEngineWarnErrorsDeep);
  if (value !== null && typeof value === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(value as object)) o[k] = normalizeEngineWarnErrorsDeep((value as never)[k]);
    return o;
  }
  return value;
}

// ── behavioral scenario surface driver — shared by write-path (WP2-write)
//    and read-path (WP2-read): behavioral outcomes on live PG, positional
//    volatile masking runner-side, never the testee. The ONLY per-surface
//    variation is the op/outcome vocabulary. ──────────────────────────────
async function driveScenarioSurface(
  surface: string,
  opName: string,
  outcomeKey: string,
): Promise<never> {
  interface ScenarioGoldenCase {
    id: string;
    input: { arrange: { sql: string[] }; op: unknown };
    outcome: unknown;
  }
  const cases: { id: string; verdict: "pass" | "fail"; detail?: string }[] = [];
  const wg = golden as unknown as { cases: ScenarioGoldenCase[] };
  // one scenario at a time, IN ORDER — scenarios are stateful on the shared
  // dev-machine PG and must never interleave.
  const requests = wg.cases.map((c) => ({ id: c.id, op: opName, input: c.input }));
  const responses = await drive(requests);
  for (const c of wg.cases) {
    const r = responses.get(c.id);
    if (!r) {
      cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" });
      continue;
    }
    if (!r.ok) {
      cases.push({ id: c.id, verdict: "fail", detail: `testee errored on ${opName}: ${r.error}` });
      continue;
    }
    const out = r.output as unknown as { k: string; v: unknown };
    if (!out || out.k !== outcomeKey) {
      cases.push({ id: c.id, verdict: "fail", detail: `output is not a ${outcomeKey} object` });
      continue;
    }
    // positional volatile masking lives runner-side: the testee reports raw
    // outcomes (uuid/timestamp values random per run), the runner substitutes
    // <uuid-N>/<ts-N> in first-appearance order — positions are deterministic
    // because scenario execution is deterministic.
    const masked = surface === "entity-export-engine" ? maskExportVolatileDeep(out.v) : surface === "fle-erasure" ? maskEraVolatile(out.v) : maskWriteVolatileDeep(out.v);
    if (!deepEqual(normalizeEngineWarnErrorsDeep(masked), normalizeEngineWarnErrorsDeep(c.outcome))) {
      const exp = JSON.stringify(normalizeEngineWarnErrorsDeep(c.outcome));
      const got = JSON.stringify(normalizeEngineWarnErrorsDeep(masked));
      let i = 0;
      while (i < Math.min(exp.length, got.length) && exp[i] === got[i]) i++;
      cases.push({
        id: c.id,
        verdict: "fail",
        detail: `outcome drift at char ${i}: expected …${exp.slice(Math.max(0, i - 30), i + 90)}… got …${got.slice(Math.max(0, i - 30), i + 90)}…`,
      });
      continue;
    }
    cases.push({ id: c.id, verdict: "pass" });
  }
  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

// ── behavioral scenario surface dispatch — write-path and read-path share
//    the ONE driver above; only the op/outcome vocabulary differs. ────────
if (golden.surface === "write-path") await driveScenarioSurface("write-path", "write-run", "write-outcome");
if (golden.surface === "write-modes-runtime") await driveScenarioSurface("write-modes-runtime", "write-modes-run", "write-modes-outcome");
if (golden.surface === "read-path") await driveScenarioSurface("read-path", "read-run", "read-outcome");
if (golden.surface === "entity-list-composition") await driveScenarioSurface("entity-list-composition", "list-composition-run", "list-composition-outcome");
if (golden.surface === "fle-query-plane") await driveScenarioSurface("fle-query-plane", "fle-query-plane-run", "fle-query-plane-outcome");
if (golden.surface === "fle-erasure") await driveScenarioSurface("fle-erasure", "fle-erasure-run", "fle-erasure-outcome");
if (golden.surface === "entity-meta-merge") await driveScenarioSurface("entity-meta-merge", "meta-merge-run", "meta-merge-outcome");
if (golden.surface === "nav-derivation") await driveScenarioSurface("nav-derivation", "nav-derivation-run", "nav-derivation-outcome");
if (golden.surface === "entity-meta-derivation") await driveScenarioSurface("entity-meta-derivation", "entity-meta-derivation-run", "entity-meta-derivation-outcome");
if (golden.surface === "schema-ddl-generation") await driveScenarioSurface("schema-ddl-generation", "schema-ddl-generation-run", "schema-ddl-generation-outcome");
if (golden.surface === "schema-diff-evolution") await driveScenarioSurface("schema-diff-evolution", "schema-diff-evolution-run", "schema-diff-evolution-outcome");
if (golden.surface === "ref-display-joins") await driveScenarioSurface("ref-display-joins", "ref-display-run", "ref-display-outcome");
if (golden.surface === "iana-pair-validation") await driveScenarioSurface("iana-pair-validation", "iana-pair-run", "iana-pair-outcome");
if (golden.surface === "sequence-runtime") await driveScenarioSurface("sequence-runtime", "sequence-run", "sequence-outcome");
if (golden.surface === "cache-runtime") await driveScenarioSurface("cache-runtime", "cache-run", "cache-outcome");
if (golden.surface === "entity-authoring-parity") await driveScenarioSurface("entity-authoring-parity", "authoring-project", "authoring-projection");
if (golden.surface === "events") await driveScenarioSurface("events", "events-run", "events-outcome");
if (golden.surface === "schema-domain") await driveScenarioSurface("schema-domain", "schema-domain-run", "schema-domain-outcome");
if (golden.surface === "service-lifecycle") await driveScenarioSurface("service-lifecycle", "service-lifecycle-run", "service-lifecycle-outcome");
if (golden.surface === "config-resolution") await driveScenarioSurface("config-resolution", "config-resolution-run", "config-resolution-outcome");
if (golden.surface === "auth-gateway-identity") await driveScenarioSurface("auth-gateway-identity", "auth-gateway-identity-run", "auth-gateway-identity-outcome");
if (golden.surface === "http-provenance") await driveScenarioSurface("http-provenance", "http-provenance-run", "http-provenance-outcome");
if (golden.surface === "http-server-boot") await driveScenarioSurface("http-server-boot", "http-server-boot-run", "http-server-boot-outcome");
  if (golden.surface === "rpc-route-dispatch") await driveScenarioSurface("rpc-route-dispatch", "rpc-route-dispatch-run", "rpc-route-dispatch-outcome");
  if (golden.surface === "route-auth-rbac") await driveScenarioSurface("route-auth-rbac", "route-auth-rbac-run", "route-auth-rbac-outcome");
  if (golden.surface === "route-apikey-auth") await driveScenarioSurface("route-apikey-auth", "route-apikey-auth-run", "route-apikey-auth-outcome");
  if (golden.surface === "route-mfa-stepup") await driveScenarioSurface("route-mfa-stepup", "route-mfa-stepup-run", "route-mfa-stepup-outcome");
  if (golden.surface === "route-sse-stream") await driveScenarioSurface("route-sse-stream", "route-sse-stream-run", "route-sse-stream-outcome");
  if (golden.surface === "route-traffic-enforcement") await driveScenarioSurface("route-traffic-enforcement", "route-traffic-enforcement-run", "route-traffic-enforcement-outcome");
  if (golden.surface === "entity-crud-core") await driveScenarioSurface("entity-crud-core", "entity-crud-core-run", "entity-crud-core-outcome");
  if (golden.surface === "entity-extended-ops") await driveScenarioSurface("entity-extended-ops", "entity-extended-ops-run", "entity-extended-ops-outcome");
  if (golden.surface === "entity-export-engine") await driveScenarioSurface("entity-export-engine", "entity-export-engine-run", "entity-export-engine-outcome");
  if (golden.surface === "service-routes-composition") await driveScenarioSurface("service-routes-composition", "service-routes-composition-run", "service-routes-composition-outcome");
  if (golden.surface === "microservice-boot-env") await driveScenarioSurface("microservice-boot-env", "microservice-boot-env-run", "microservice-boot-env-outcome");
  if (golden.surface === "message-key-provider") await driveScenarioSurface("message-key-provider", "message-key-provider-run", "message-key-provider-outcome");
  if (golden.surface === "secret-vault-reader") await driveScenarioSurface("secret-vault-reader", "secret-vault-reader-run", "secret-vault-reader-outcome");
if (golden.surface === "boot-orchestration") await driveScenarioSurface("boot-orchestration", "boot-orchestration-run", "boot-orchestration-outcome");
if (golden.surface === "logger-format") await driveScenarioSurface("logger-format", "logger-format-run", "logger-format-outcome");

// ── sql-generation surface driver (additive — ext-json path below unchanged) ──
if (golden.surface === "sql-generation") {
  interface SqlStep { sql: string; params: unknown[] }
  interface SqlGolden {
    cases: { id: string; op: string; entity: string; input: unknown; transcript: SqlStep[] }[];
  }
  const sg = golden as unknown as SqlGolden;
  // the surface mask rule (spec/golden-format.md §6.5) lives runner-side:
  // the testee reports raw SQL and never normalizes — it never judges.
  const maskSql = (sql: string) =>
    sql.replace(/tmp_(add|update|delete|old)_([a-z0-9_]+?)_[0-9a-f]{16}\b/g, "tmp_$1_$2_XXXXXXXXXXXXXXXX");

  const requests: { id: string; op: string; input: unknown }[] = [];
  for (const c of sg.cases)
    requests.push({ id: c.id, op: "sql-generate", input: { entity: c.entity, operation: c.op, args: c.input } });

  const responses = await drive(requests);

  const firstDiff = (a: string, b: string): number => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
    return a.length === b.length ? -1 : n;
  };

  for (const c of sg.cases) {
    const r = responses.get(c.id);
    if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
    if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on sql-generate: ${r.error}` }); continue; }
    const out = r.output as unknown as { k: string; v: SqlStep[] };
    if (!out || out.k !== "sql-transcript" || !Array.isArray(out.v)) {
      cases.push({ id: c.id, verdict: "fail", detail: "output is not a sql-transcript" });
      continue;
    }
    const got = out.v;
    const want = c.transcript;
    if (got.length !== want.length) {
      cases.push({ id: c.id, verdict: "fail", detail: `step count mismatch — expected ${want.length} steps got ${got.length}` });
      continue;
    }
    let failed = false;
    for (let i = 0; i < want.length; i++) {
      const gotSql = maskSql(String(got[i]?.sql ?? ""));
      if (gotSql !== want[i].sql) {
        const at = firstDiff(gotSql, want[i].sql);
        cases.push({
          id: c.id, verdict: "fail",
          detail: `step ${i + 1} sql mismatch at char ${at} — expected …${JSON.stringify(want[i].sql.slice(Math.max(0, at - 40), at + 60))} got …${JSON.stringify(gotSql.slice(Math.max(0, at - 40), at + 60))}`,
        });
        failed = true;
        break;
      }
      if (!deepEqual(got[i]?.params ?? null, want[i].params)) {
        cases.push({
          id: c.id, verdict: "fail",
          detail: `step ${i + 1} params mismatch — expected ${JSON.stringify(want[i].params).slice(0, 160)} got ${JSON.stringify(got[i]?.params).slice(0, 160)}`,
        });
        failed = true;
        break;
      }
    }
    if (!failed) cases.push({ id: c.id, verdict: "pass" });
  }

  const passC = cases.filter((c) => c.verdict === "pass").length;
  const failC = cases.filter((c) => c.verdict === "fail").length;
  const report = {
    harness: "primebrick-fabric conformance harness v0",
    surface: golden.surface,
    testee: testeeFile,
    started_at: new Date().toISOString(),
    totals: { pass: passC, fail: failC },
    cases,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`surface=${golden.surface} testee=${testeeFile}`);
  console.log(`PASS ${passC}  FAIL ${failC}  total ${cases.length}`);
  for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
  console.log(`report: ${outPath}`);
  process.exit(failC === 0 ? 0 : 1);
}

const requests: { id: string; op: string; input: unknown }[] = [];
for (const c of golden.ser) requests.push({ id: c.id, op: "ser", input: c.input });
for (const c of golden.des) requests.push({ id: c.id, op: "des", input: { k: "wire", v: c.wire } });
for (const c of golden.neg) requests.push({ id: c.id, op: "des", input: { k: "wire", v: c.wire } });

const responses = await drive(requests);

for (const c of golden.ser) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on serialize: ${r.error}` }); continue; }
  const wire = (r.output as unknown as { v: string }).v;
  if (wire === c.wire) cases.push({ id: c.id, verdict: "pass" });
  else cases.push({ id: c.id, verdict: "fail", detail: `wire mismatch — expected ${JSON.stringify(c.wire)} got ${JSON.stringify(wire)}` });
}

for (const c of golden.des) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (!r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `testee errored on parse: ${r.error}` }); continue; }
  if (deepEqual(r.output, c.expect)) cases.push({ id: c.id, verdict: "pass" });
  else cases.push({ id: c.id, verdict: "fail", detail: `descriptor mismatch — expected ${JSON.stringify(c.expect).slice(0, 200)} got ${JSON.stringify(r.output).slice(0, 200)}` });
}

for (const c of golden.neg) {
  const r = responses.get(c.id);
  if (!r) { cases.push({ id: c.id, verdict: "fail", detail: "no response from testee" }); continue; }
  if (r.ok) { cases.push({ id: c.id, verdict: "fail", detail: `expected rejection but parse SUCCEEDED — strict validation absent` }); continue; }
  const marker = markerOf(c.error_prefix);
  if (marker === null) {
    cases.push({ id: c.id, verdict: "pass", detail: "throws-only (error prefix carries no ext-json: marker — engine text not contractual)" });
  } else if ((r.error ?? "").includes(marker)) {
    cases.push({ id: c.id, verdict: "pass" });
  } else {
    cases.push({ id: c.id, verdict: "fail", detail: `error text mismatch — expected marker ${JSON.stringify(marker)} in ${JSON.stringify((r.error ?? "").slice(0, 160))}` });
  }
}

// ── verdict report ────────────────────────────────────────────────────────
const pass = cases.filter((c) => c.verdict === "pass").length;
const fail = cases.filter((c) => c.verdict === "fail").length;
const report = {
  harness: "primebrick-fabric conformance harness v0",
  surface: golden.surface,
  testee: testeeFile,
  started_at: new Date().toISOString(),
  totals: { pass, fail },
  cases,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");

console.log(`surface=${golden.surface} testee=${testeeFile}`);
console.log(`PASS ${pass}  FAIL ${fail}  total ${cases.length}`);
for (const c of cases) if (c.verdict === "fail") console.log(`  FAIL ${c.id}: ${c.detail}`);
console.log(`report: ${outPath}`);
process.exit(fail === 0 ? 0 : 1);
