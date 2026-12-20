# AI AGENT INSTRUCTIONS - primebrick-v3-fabric-spec

## Documentation is the contract — code is the proof

- Docs (`AGENTS.md`, `.devin/rules/`, `docs/ai/`) are the source of truth for
  HOW work happens here. Extraction source code is never documentation.
- Need to know how to do something? Find it in the doc FIRST. Read code only
  as the prova del 9 — to verify behavior matches the doc.
- Doc and code disagree? Report the discrepancy — do NOT fix docs silently
  and do NOT create new files in `.devin/rules/` or `docs/` on your own
  initiative: propose the text, write only after approval.
- Before claiming "a doc is missing", check the index: `docs/ai/README.md`.

## ⚠️ COMMIT CADENCE — every change turn commits

A turn that modifies files ENDS with a commit, immediately pushed — the user
has authorized this cadence as a standing rule.

- Before every commit: run `bun test` AND re-run the touched extractors —
  byte-identical regeneration is the runtime verification of this repo.
- **A green test run alone is never enough if extractors were touched** —
  the oracle property (byte-identical golden regeneration) is the proof.
- See `docs/ai/commit-verification.md` and `docs/gitflow.md`.

## Repository overview

`primebrick-v3-fabric-spec` is the **language-neutral contract** of the
Primebrick fabric — see `README.md`. It is the root artifact of the polyglot
program (workspace plan: `primebrick-workspace/ai-plans/arch-polyglot-root.md`):
Python and C# implementations are measured against these vectors, never
against the TypeScript source directly.

**Hard invariants:**

- **No implementation code lives here** — extraction tooling, harness, specs
  and prose specification only.
- **Golden files are extraction output** — never hand-edited, never authored.
  Contract evolution = reference implementation changes → re-extract →
  human-reviewed diff.
- **No real key material, ever** — crypto vectors use fixture-fake material
  by construction; a real key in this repo is a security incident.
- **Byte fidelity** — LF enforced via `.gitattributes`; wire-format contracts
  cannot tolerate newline drift.
- **Extraction is source-imported** from sibling checkouts
  (`../primebrick-v3-core`, `../primebrick-v3-sdk`, later `../primebrick-dal-v3`)
  — the reference implementation is the input, never a copy of it.

**Documentation language:** all `*.md` files use **English** (governance docs;
analysis ledgers in workspace plans may be Italian).

## Commands

| action | command |
|---|---|
| test | `bun test` |
| extract ext-json | `bun run extract:ext-json` |
| extract crypto | `bun run extract:crypto` |
| extract meta | `bun run extract:meta` |
| extract type-mapping | `bun run extract:type-mapping` |
| extract sql | `bun run extract:sql` |
| extract http | `bun run extract:http` |
| extract migrations | `bun run extract:migrations` |
| extraction freshness gate | `bun run check:extraction` (also `build` — drift exits 1, tree left regenerated as review evidence) |
| compliance matrix regeneration | `bun run compliance:update` — python testees run **inside the dev container by doctrine, never host python**; read `docs/ai/conformance-environment.md` FIRST |
| gitflow audit | `bun ../primebrick-v3-sdk/tools/gitflow.ts audit` |

## Conventions

- **Tagged descriptors for bigint** — JSON cannot carry bigint; vectors encode
  values as `{"k":"bigint","v":"<decimal digits>"}` and siblings
  (`number`/`string`/`bool`/`null`/`array`/`object`). The golden format is
  frozen since milestone M1.5 — see `spec/golden-format.md`.
- **Fixture material is labeled fake** — every crypto fixture key carries
  `FIXTURE-FAKE` in its value so no scanner or human can mistake it.
- **Escape-exact construction** — test strings with escapes are built
  programmatically (char codes), never hand-written literals: transport
  layers eat backslashes.
- **Negative vectors are contract** — rejection behavior (duplicate keys,
  tampered ciphertext) is as contractual as acceptance.

## GitFlow

This repository follows GitFlow. AI agents MUST follow `docs/gitflow.md`.
Bases are merge-only; work lands on `feature/*` branches; closing is only via
the governed tool.

## Package versioning — FIXED versions only (MANDATORY)

All dependency versions in `package.json` MUST be exact — no ranges.
See `docs/ai/package-versioning.md`.

## Further documentation

- `docs/ai/README.md` — AI docs index
- `.devin/rules/` — always-on rule pointers
