# AI Documentation — primebrick-v3-fabric-spec

AI-first documentation for the language-neutral fabric contract repo.

## Documents

- [workflow.md](./workflow.md) — Tic-Toc planning, plan-first, empirical-or-nothing
- [conformance-environment.md](./conformance-environment.md) — python conformance runs inside the dev container, never on host python — prerequisites, invocations, enforcement
- [commit-verification.md](./commit-verification.md) — commit cadence & verification contract
- [enforcement-over-verification.md](./enforcement-over-verification.md) — enforcement at construction, never by skippable check
- [always-check-rules-first.md](./always-check-rules-first.md) — pre-action rule checklist
- [file-operations.md](./file-operations.md) — empirical file verification, no editor assumptions
- [temp-files.md](./temp-files.md) — temporary file hygiene
- [package-versioning.md](./package-versioning.md) — fixed versions only
- [dev-server.md](./dev-server.md) — process lifecycle (no dev server variant)

## Repository-specific contract

The behavioral contract of this repo itself is executable:
`specs/repo-governance.spec.ts` — governance coherence, golden completeness,
extractor byte-reproducibility, gitflow enforcement. Run `bun test`.
