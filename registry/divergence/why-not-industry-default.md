# Divergence chapter — why not the industry default

The rationale chapters (program pattern P10): three places where the
Primebrick contract deliberately departs from the most common industry
choice. Each is a documented decision with its reasoning — implementers
must know these are choices, so that reproducing them is intentional and
deviating from them is visible.

## 1. Bare-number encoding for bigint — not the string-marker convention

**The industry default**: large-integer JSON transports usually encode
bigints as strings (or as tagged objects like `{"$type":"bigint","value":…}`),
because JSON parsers in most languages silently lose precision beyond 2^53.
Protocol Buffers' JSON mapping famously serializes int64 as a string for
exactly this reason.

**The Primebrick choice**: bigint serializes as a **bare JSON number** —
a bare number token with no marker, no quoting (evidence:
`primebrick-v3-core/src/ext-json.ts`; the
C# plan census at `arch-polyglot-csharp-microservices.md:56` corrected
early wrong assumptions on this exact point). Recovery is lexical: the
deserializer reconstructs typing from the token shape per `spec/ext-json.md`
§4.1, never from a hint.

**The rationale**: we control both ends of the wire. The serializer never
emits a non-integer as a bare token in a bigint position, and the
deserializer's contract is defined over token shape, so no information is
needed beyond what RFC 8259 already carries. The string convention exists
to protect consumers using stock parsers; our consumers use the ext-json
codec by construction — that is what the codec is for. The cost is real
and documented: any consumer bypassing the codec (a stock `JSON.parse` in
a debugging tool, a middleware inspecting payloads) sees unguarded numbers.
That cost is accepted — the codec is the only sanctioned consumer.

## 2. Internal spec format — not a standard wire-spec format

**The industry default**: describe HTTP surfaces in OpenAPI, async
surfaces in AsyncAPI, and treat those documents as the contract.

**The Primebrick choice**: the contract is the golden corpus plus prose
spec chapters in THIS repository — an internal format designed for
byte-exact behavioral comparison (program pattern RP8: the format is
internal-first, exportable as views).

**The rationale**: OpenAPI documents schemas — the shape of valid
messages. It does not document behavior: what SQL a canonical operation
constructs, what error text a migration failure surfaces, what byte order
a key ordering produces, what a tampered envelope is rejected with. The
golden corpus captures *executions*, not shapes — and conformance is
measured by re-execution against a testee, which no schema format can
express. Standard formats are export targets: an OpenAPI document can be
generated from the contract as a view for tooling ecosystems, but it is a
projection, never the source of truth.

## 3. No AsyncAPI foundation — not yet, deliberately

**The industry default**: event-driven contracts documented in AsyncAPI
from day one.

**The Primebrick choice**: the NATS surface is contracted through the same
golden/prose mechanism as everything else; AsyncAPI is not the foundation.

**The rationale**: the AsyncAPI NATS binding was immature at decision time
(v0.1.0-era coverage of core NATS semantics: queue groups, request/reply
over subjects, JetStream interactions poorly represented). Founding the
contract on a binding that cannot express the semantics being contracted
produces documents that look standard and verify nothing. When the binding
matures, an AsyncAPI projection can be exported as a view — the same
doctrine as OpenAPI. The foundation is behavioral evidence; document
formats follow.
