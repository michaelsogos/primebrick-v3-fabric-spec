# Divergence chapter — Python runtime behavior

Ordered pre-port by the Python plan itself (`arch-polyglot-python-microservices.md`
§10.5): contextvars, tx-scoping, cache rules, validation single-source.
These are not wire-format divergences — they are runtime-architecture
divergences: places where the Python execution model differs from the
TypeScript reference in ways that silently change observable behavior.

## contextvars — async-local identity propagation

The TS reference carries the authenticated identity, the RBAC session and
the request context through async-local storage: every layer below the
transport can resolve "who is acting" without parameter threading, and the
entity routes depend on it for permission enforcement. Python's equivalent
is `contextvars` — but with a structural divergence:

- asyncio task spawning copies the context AT CREATION TIME: work spawned
  before the auth session is established never sees it. Background
  continuations, fire-and-forget publishes, and queue consumers each need
  an explicit propagation decision.
- Thread-based executors (sync db drivers in a threadpool) do NOT propagate
  contextvars at all — the identity silently vanishes, and permission
  checks then run as nobody. A conforming port MUST define and document
  exactly how identity crosses task/thread boundaries — anything implicit
  is a bug waiting for production.

## tx-scoping — transaction-bound repositories

In the reference, write operations bind their repository to the enclosing
transaction: transaction-scoped paths bypass request-level decoration (the
M2.4 lesson — the seam that missed them). Python diverges structurally:

- async drivers hand out connection objects with explicit lifetime —
  nothing stops a coroutine from escaping the transaction boundary with a
  live cursor, where TS would have settled the scope structurally.
- Context-manager discipline (`async with`) is opt-in, not enforced: a
  conforming port MUST make transactional scope unsescapable-by-construction
  for the canonical operations, because the migration atomicity and bulk
  contracts depend on it.

## cache rules — memoization without coherence semantics

The reference pins where caching is legal (auth config resolution,
per-operation DEK lifetimes) and forbids it elsewhere. Python diverges in
the OTHER direction: decorators like `functools.lru_cache` make accidental
caching one import away — and an accidental cache on auth or permission
resolution is a security divergence, not a performance choice. The port
MUST treat cache introduction as a contract-significant decision with an
explicit invalidation story — never a convenience decorator.

## validation single-source — the schema of truth

The reference validates envelopes strictly at the transport edge against
ONE declaration (the entity/operation schemas — e.g. the create-envelope
strictness evidenced by `create/validation-error-envelope`). Python makes
parallel validation definitions cheap (pydantic models hand-written per
endpoint): the divergence is duplication — two validators that drift. A
conforming port MUST derive validators from the single entity declaration
and reject unknown fields exactly as the reference does — envelope
strictness is byte-observable behavior, not politeness.

## What a port MUST do

1. Document the contextvars propagation design across tasks AND threads —
  explicit, tested, never implicit.
2. Make transaction scope structurally inescapable for canonical operations.
3. Treat every cache introduction as a contract decision with invalidation
  semantics — banned by default on auth/permission paths.
4. Derive all validation from the single entity declaration; strictness
  identical to the reference, envelope keys byte-exact.
