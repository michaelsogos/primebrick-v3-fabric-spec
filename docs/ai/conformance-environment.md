# Conformance execution environment — python runs inside the dev container, never on the host

> Canonical doctrine for executing the conformance harness against python
> testees. This is enforcement, not advice: the harness implements it by
> construction, and this page explains what every agent must know.

## The rule

**Python conformance testees execute inside the dev container image
`primebrick-py-boilerplate:dev`. Host python is never the measurement
environment.** No environment variable is needed or wanted on the governed
path — `harness/run.ts` spawns the docker target by default.

### Why — the incident this closes

A host-python execution is a corrupted measurement by construction:

- **dependency drift is invisible** — the host interpreter may lack `psycopg`
  or `nats-py`; every live-PG/NATS surface then fails for reasons that say
  nothing about conformance, and a matrix regenerated over that evidence is a
  lie with a green-looking shape (blank cells, false REDs).
- **platform behavior differs** — asyncio, subprocess and signal semantics
  on a Windows host are not the Linux container the products run in.
- **interpreter version drifts** — products pin the exact interpreter as a
  physical fact of the container image (W21/W22 dev-container doctrine,
  `arch-polyglot-python-microservices.md` §13.53); the conformance world
  measures inside that same pin or it measures nothing.

This page exists because exactly this failure occurred in session
(2026-12-16): a matrix regeneration ran under host python, every behavioral
surface false-failed, and the corrupted artifact had to be restored from git.
The harness then grew teeth: docker is the default, a missing image or a
missing python report is a hard failure, never a silent blank.

## What the harness enforces mechanically

1. **docker target by default** — `.py` testees spawn as
   `docker run --rm -i --network host` with the workspace repos mounted
   read-only under `/ws`; the stdin/stdout batch protocol is unchanged.
2. **image preflight** — the runner checks `docker image inspect` once per
   process and exits loud with the remediation when the daemon or the image
   is absent. There is no degraded mode.
3. **no blank python cells** — `tools/build-compliance.ts` refuses to emit a
   matrix when a python testee exists but produced no report. Blank means
   "surface never ported", never "measurement unavailable".

## Prerequisites — the machine checklist

1. **Docker daemon running** (Docker Desktop on Windows).
2. **Host networking enabled** — the docker target uses `--network host` so
   loopback inside the container means the host; on Docker Desktop this
   requires version ≥ 4.29 with host networking enabled in settings.
3. **The dev image present**:

   ```
   cd ../primebrick-us-v3/py-boilerplate
   docker build -t primebrick-py-boilerplate:dev .
   ```

4. **Infra fixtures up, per surface needs** — the same infra the reference
   extraction uses:
   - dev PostgreSQL for behavioral-on-real-DB surfaces (read-path,
     write-path, entity-*, migrations, …) — `DATABASE_URL` is plumbed by the
     runner from `../primebrick-dal-v3/.env` and forwarded into the
     container; never set it by hand.
   - the lifecycle fixture broker for service-lifecycle — dev-stack governed,
     never manual: `dev-stack start spec-env` births `spec-nats-lifecycle`
     (group `prime-bricks-specs`, broker on `:4229`); `dev-stack stop spec-env`
     removes it. Fixtures die by command, never by memory.
   - the dev NATS/PG stack for boot-orchestration (it boots real services).

## How to run — the only two invocations an agent needs

Single surface (report lands in `harness/out/`):

```
bun harness/run.ts golden/<surface>/vectors.json harness/testees/py/<surface>-testee.py harness/out/<surface>.py.json
```

Full compliance matrix regeneration:

```
bun run compliance:update
```

No env vars. No venv activation. No interpreter selection. If either command
fails, the failure is evidence — never patch around it with host execution.

## The escape hatch — and why it is not for you

`PRIMEBRICK_PYTHON_TARGET=host` (optionally with `PRIMEBRICK_PYTHON_BIN`
pointing at a specific interpreter) exists for emergency debugging of the
harness itself. It is never legitimate for:

- matrix regeneration (`compliance:update`),
- conformance evidence cited in plans or ledgers,
- RED/GREEN proof of any wave.

Evidence produced on the host target is not conformance evidence.
