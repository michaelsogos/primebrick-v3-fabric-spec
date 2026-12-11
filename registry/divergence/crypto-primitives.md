# Divergence chapter — crypto primitives

## The contract

Two crypto families are contractual:

1. **The fabric crypto envelope** (`fabric-crypto` surface): AES-256-GCM
   authenticated encryption with generationed keys. Wire shape keys are
   `{data, enc, gen, iv}` with `enc = 1`; iv is 12 bytes base64url-encoded
   (evidence: `structural_random_iv` in the crypto golden — `iv_b64url_len: 16`).
   Tampering MUST be rejected with `INTEGRITY_VIOLATION` behavior (evidence:
   `neg/tampered-ciphertext`, `neg/unknown-generation`, `neg/wrong-key`).
   Key derivation is HMAC-based and deterministic per generation (evidence:
   `derive/gen-1`, `derive/gen-2`, `derive/gen-100-same-partb`).
2. **ed25519 manifest signing** (migration surface): patches ship with a
   signed MANIFEST.json; verification is fail-closed (evidence:
   `tamper/manifest-sha-mismatch`, `tamper/manifest-missing` in the
   migration golden).

## Where languages diverge

### Python — batteries included, watch the encoding seams

The `cryptography` package covers AES-GCM and ed25519 natively. Traps:

- **base64url without padding**: the iv encoding is base64url — Python's
  `base64.urlsafe_b64encode` emits padding `=` characters that must be
  stripped to match the wire length contract exactly. A one-character
  difference is a byte-level conformance failure.
- **ed25519 key encoding**: keys move as DER bytes base64-encoded (SPKI /
  PKCS8 in the reference scaffolding). `cryptography` exposes the right
  serialization but requires explicit format arguments — defaults differ.

### C# — AES-GCM native, ed25519 is NOT first-class

- AES-GCM: `System.Security.Cryptography.AesGcm` is native since .NET Core
  3.0 — but constructor and tag-length conventions differ across framework
  versions; the port must pin them explicitly.
- **ed25519 is the sharp divergence**: .NET has no first-class managed
  ed25519 implementation in the base class library for most target
  frameworks. The realistic paths are NSec or BouncyCastle. This is a
  dependency decision the port MUST make explicitly and document — what is
  not acceptable is silently weakening verification because the primitive
  was inconvenient.
- base64url likewise needs manual padding handling — .NET's
  `Convert.ToBase64String` is not url-safe and pads.

## What a port MUST do

1. Implement AES-256-GCM with the exact wire shape `{data, enc, gen, iv}`,
   `enc = 1`, iv 12 bytes base64url unpadded.
2. Reject tampering, unknown generations, and wrong keys fail-closed — the
   negative vectors are as contractual as acceptance.
3. Implement ed25519 verify/sign with the documented encoding; declare the
   dependency choice explicitly (Python: `cryptography`; C#: documented
   external package).
4. Treat encoding seams (base64url padding, DER formats) as contract
   surface — they are byte-observable.
