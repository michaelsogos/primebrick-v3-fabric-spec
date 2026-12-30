# signature-ed25519 — the platform signature primitive contract

> Version 0.1.0 — arch-module-certification wave 1. Schema pinned `sig:v1`
> (DECISIONS 2026-12-30): a single versioned scheme for the whole platform,
> never per-key algorithm agility — cryptographic agility is the downgrade
> attack vector. If the algorithm ever ages out, the entire schema migrates
> to v2, never mixed.

## Scope

This chapter is the byte-level contract of the platform's ed25519 signature
primitive (RFC 8032). It is the root of the module-certification program:
author signing at build time, artifact verification at install time, runtime
challenge-response at brick boot. Every language implementation — TypeScript,
Python, Rust, C#, Go, Java, Kotlin — is measured against the same golden
corpus (`golden/signature-ed25519/vectors.json`), never against another
implementation.

Out of scope here (later waves of the certification program): the envelope
and package formats that carry keys and signatures, the signing CLI tooling,
the trusted-keys registry, the boot challenge protocol.

## Byte formats

| quantity | size | representation in vectors |
|---|---|---|
| seed (private key material) | 32 bytes raw | lowercase hex |
| public key | 32 bytes raw | lowercase hex |
| signature | 64 bytes raw | lowercase hex |
| fingerprint | 64 lowercase hex chars | the string itself |

ed25519 is **deterministic**: the same key over the same message always
produces the same signature, bit for bit, in every conformant implementation.
This property is what makes byte-exact cross-language conformance possible
and is itself contractual — an implementation whose signatures vary for
identical input is non-conformant even if every signature verifies.

## Operations

### derive-public

Input: seed (32 bytes). Output: the raw 32-byte public key.
The derivation is part of the contract (not only the verify operation)
because runtime key custody derives the public half locally.

### sign

Input: seed (32 bytes), message (arbitrary bytes — empty, utf-8 text,
binary, long). Output: the 64-byte signature, byte-exact deterministic.

### verify

Input: public key (32 bytes), message, signature (64 bytes). Output:
**boolean**.

**The critical semantics:** a verification mismatch — tampered message,
tampered signature, wrong key — is boolean `false`, NEVER an exception.
Verification failure is an ordinary outcome of the operation (every
install-time rejection and every runtime forgery attempt flows through it),
and implementations that raise on mismatch break the contract's control
flow. Exceptions are reserved for malformed input, below.

### fingerprint

Input: public key (32 bytes). Output: lowercase hex SHA-256 of the raw
32-byte public key — 64 characters. This is the operator-facing string
compared at install time (the active TOFU verification): operators copy and
paste it, never type it, so length is irrelevant and lowercase hex is the
least ambiguous alphabet. SHA-256 is natively available in every target
ecosystem.

## Malformed input — the error contract

Inputs of wrong length are programming errors, not verification outcomes.
They raise/throw with stable machine codes, contractual as substrings:

| code | condition |
|---|---|
| `ED25519_INVALID_SEED_LENGTH` | seed is not exactly 32 bytes |
| `ED25519_INVALID_PUBLIC_KEY_LENGTH` | public key is not exactly 32 bytes |
| `ED25519_INVALID_SIGNATURE_LENGTH` | signature is not exactly 64 bytes |

An implementation that silently accepts, truncates or pads malformed input
is non-conformant by construction.

## Implementation notes (NOT contractual)

- Web Crypto cannot import a raw ed25519 seed directly; the reference wraps
  it in the fixed PKCS#8 v1 DER prefix for curve ed25519 (RFC 8410:
  `302e020100300506032b657004220420` + seed) — a pure byte concatenation.
  How a language feeds bytes into its crypto library is its own business;
  only the input/output byte behavior is contractual.
- The platform already carries an ed25519 consumer at the envelope layer:
  migration MANIFEST signing (SPKI/PKCS8 DER key formats, base64). That
  representation layer is orthogonal to this primitive contract — envelope
  formats are decided in the packaging wave, with the existing usage as
  input evidence.

## Non-vacuity of the corpus

The corpus is armed, not illustrative:

- `verify-reject/*` cases fail any always-true implementation;
- `neg/*` cases fail any lenient implementation;
- the extraction refuses to run unless the reference reproduces the anchored
  bytes measured identical across python + rust + bun in the design probes
  (`derive-public/seed-seven` → `ea4a6c63…`, `sign/primebrick-anchor` →
  `f5c2f8e6…`) — the contract is born cross-verified, never self-referential.
