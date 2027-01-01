# brick-certification — the brick runtime certification algebra

> Version 0.1.0 — arch-module-certification wave-4 closeout. The wire-level
> mathematics every brick SDK reproduces byte-exactly in every language:
> enrollment proof-of-possession, runtime certificate verification, service
> payload proofs. Measured against `golden/brick-certification/vectors.json`.

## Scope and perimeter

This chapter pins the portable algebra of the certification chain
(ratified arch-module-certification §9/§11):

- the brick generates its runtime ed25519 keypair in-process — the private
  key NEVER moves anywhere;
- enrollment carries only public data over the plaintext seam
  `service.enroll` — integrity comes from signatures, never transport;
- every signature is ed25519 over canonicalJson (canonical-json chapter)
  of the unsigned shape — deterministic, byte-exact reproducible in every
  conformant implementation.

OUT OF SCOPE (platform-internal, never brick-SDK contract): mesh-root
derivation of the KMS keys, registry row signatures, the enrollment
server-side gates, verdict algebra of the lifecycle consumer.

## Byte formats

| quantity | representation |
|---|---|
| seeds, raw public keys | lowercase hex in vectors; raw bytes in implementations |
| signatures, spki envelopes | base64 in wire shapes and vectors |
| artifact hash, fingerprints | lowercase sha256 hex |
| spki envelope | fixed 12-byte prefix `302a300506032b6570032100` (RFC 8410) + raw 32-byte key |

## The algebra — operation contracts

### keypair-spki

The runtime keypair derivation: seed (32 bytes) → raw public key (ed25519,
signature-ed25519 chapter) → spki envelope (prefix + raw key, base64).
`generateRuntimeKeypair` itself is random — the contract is the
derivation shape, measured on fixed fixture seeds.

### artifact-hash

`sha256 hex of canonicalJson(manifest without signature)` — the artifact
identity pinned in `installed_bricks` at install time. Binds brick code,
version and every file hash in one value.

### manifest-verify

Boolean verdict: the manifest `signature` must ed25519-verify over
`canonicalJson(manifest without signature)` against the raw author key
extracted from the embedded `public_key` spki envelope. Constraints:
`algo` must be exactly `sig:v1`; malformed envelopes, missing fields,
wrong signatures are all boolean `false` — **never an exception**.

### pop-sign / pop-verify — proof-of-possession (CSR semantics)

pop-sign: ed25519 signature by the runtime private key over
`canonicalJson(enrollment request without pop_signature)`, base64.
The certificate is issued only to whoever demonstrates possession of the
key being certified — a replayed request certifies a key the impostor
does not own and is therefore worthless to them.

pop-verify: boolean verdict against the raw key extracted from the
request's own `runtime_public_key` envelope. Mismatch is `false`, never
an exception.

### cert-sign / cert-verify — the KMS certificate

cert-sign (platform side, pinned for completeness): ed25519 over
canonicalJson of the unsigned certificate, base64.

cert-verify: **offline mathematical verification** — the verifier needs
nothing but the certificate and the KMS certification public key. No KMS
roundtrip, no transport trust. Mismatch is `false`, never an exception.

### payload-proof-sign / payload-proof-verify — the continuous credential

payload-proof-sign: ed25519 by the runtime private key over
`canonicalJson(payload)` — the payload signed VERBATIM, every volatile
field covered exactly as sent. Mutation of any bit after signing kills
the proof. The certificate travels beside the signature in the wire
payload (`certificate` + `payload_signature` fields added AFTER signing);
the verifier strips exactly those two fields and verifies the rest
byte-for-byte.

payload-proof-verify: boolean verdict against the raw runtime key bound
in the presented certificate. **This is ONE of two mandatory legs** — a
verifier must also verify the certificate itself offline; a valid
signature under a forged certificate is worthless.

## The integer coherence load-bearing property

All canonical serialization is integer-type-agnostic (canonical-json
chapter rule 1). The corpus proves it: the same payload signed with
number-typed integers produces byte-identical signatures to the
bigint-typed form — a payload signed before the ext-json wire boundary
verifies identically after it. Implementations in languages with a single
integer type (python) conform for free; implementations with split
numeric types must never let the type choice leak into the bytes.
