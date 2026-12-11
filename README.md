# primebrick-v3-fabric-spec

The **language-neutral contract** of the Primebrick fabric: what every
implementation — TypeScript, Python, C#, any future language — must
byte-for-byte and behavior-for-behavior satisfy.

This repo owns no implementation. TypeScript is the *reference* implementation,
not the *owner* of the contract: the artifacts here are **extracted** from the
reference behavior and become the oracle every other language is measured
against.

## What lives here

| path | content |
|---|---|
| `golden/` | machine-checkable vectors: exact inputs, exact outputs, exact errors — bigint-safe tagged descriptors, language-neutral |
| `tools/` | extraction tooling: runs the reference implementation and captures its real behavior into `golden/` |
| `spec/` | prose specification chapters (RFC2119 keywords) built on extraction evidence — grows per milestone |
| `harness/` | conformance runner + per-language testee contract — grows per milestone |
| `specs/` | persistent executable contracts about this repo itself |
| `docs/` | governance: gitflow, workflow, agent rules |

## Consuming this contract — the day-one path

A new language implementation starts here, in this order:

1. **`compliance/matrix.md`** — the public conformance matrix: surfaces
   rows, language columns, `+` only where the harness has measured green.
   Blank means honestly unknown — never assumed.
2. **`registry/test-cases.json`** — the canonical registry of every
   conformance test name (`<surface>/<case-id>`), with
   `registry/README.md` as the naming and failure-list contract.
3. **`registry/divergence/`** — the per-language divergence chapters:
   read them BEFORE writing the first line of a port.
4. **`harness/testee-protocol.md`** — the testee contract your language
   adapter implements; the harness measures you, you never judge yourself.

The spec release version is declared in `spec/manifest.json` —
consumability is versioned: minor adds, major breaks.

## Commands

| action | command |
|---|---|
| test | `bun test` |
| re-extract ext-json golden | `bun run extract:ext-json` |
| re-extract crypto golden | `bun run extract:crypto` |
| re-extract entity meta golden | `bun run extract:meta` |
| re-extract type-mapping golden | `bun run extract:type-mapping` |
| re-extract SQL golden | `bun run extract:sql` |
| re-extract HTTP golden | `bun run extract:http` |
| re-extract migrations golden | `bun run extract:migrations` |
| extraction freshness gate | `bun run check:extraction` |

Extraction imports the TypeScript reference implementation **by source** from
sibling checkouts — the workspace layout `../primebrick-v3-core`,
`../primebrick-v3-sdk` must exist (dev machines and CI both clone siblings).

## Hard rules

- **Never hand-edit golden files.** They are extraction output. If behavior
  must change, the reference implementation changes first, then extraction
  re-runs, then a human reviews the diff as a deliberate contract evolution.
- **Never commit real key material.** Crypto vectors use fixture-fake keys by
  construction.
- **Golden bytes are exact.** `.gitattributes` enforces LF — a wire-format
  contract cannot tolerate newline drift.
