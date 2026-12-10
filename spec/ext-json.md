# Ext-JSON Wire Codec

Specification version: 0.2.0

Status: Draft — the golden vector format is frozen since milestone M1.5 (`spec/golden-format.md`)

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** in this document are to be interpreted as described in RFC2119. These words are
normative only when they appear in uppercase.

## 1. Scope

Ext-JSON is the Primebrick wire codec for JSON payloads that carry exact integer
values. It is ordinary JSON on the wire, with strict parsing rules and exact
integer materialization rules. It is the only sanctioned parse/serialize path
for Primebrick wire payloads.

This chapter is the language-neutral contract for implementations in
TypeScript, Python, C#, and future languages. The TypeScript implementation in
`primebrick-v3-core` is the reference implementation, not the owner of the
contract. The executable oracle is `golden/ext-json/vectors.json`.

An implementation conforms to this specification version when it satisfies the
normative requirements in this chapter and passes the conformance vectors under
the comparison rules in §9.

## 2. Terminology

- **wire text** — the JSON text transmitted or stored as bytes.
- **bigint** — an arbitrary-precision exact integer type used for wire integers. A signed 64-bit integer type alone is not sufficient for conformance because exact wire integers can exceed 64 bits; use the language's arbitrary-precision integer type. It is never a floating-point type.
- **number** — the language's IEEE754 double-equivalent floating-point type.
- **safe integer domain** — integer values in the inclusive range
  `-(2^53 - 1)` through `2^53 - 1`.
- **problem-details object** — an RFC7807-shaped object detected by the presence
  of `type`, `title`, and `detail` as strings.
- **Tagged Descriptor** — the machine-readable, language-neutral representation
  of a value used by golden vectors and conformance harness messages.

## 3. Wire Format

1. Wire text MUST be syntactically valid strict JSON text. Primitive values,
   arrays, objects, strings, booleans, and null keep their ordinary JSON
   meaning.
2. Ext-JSON MUST NOT add type tags, wrappers, markers, or metadata fields to the
   payload wire shape. In particular, bigint values are bare JSON number tokens:
   `42`, not `"42"` and not `{"$bigint":"42"}`.
3. Default serialization MUST be compact: no insignificant whitespace. A
   pretty-printing `space` option MAY exist for display contexts and mirrors
   `JSON.stringify` indentation behavior; conformance vectors exercise the
   compact default.
4. Object members MUST preserve object key order supplied by the input object
   or ordered map. Array element order MUST be preserved exactly.
5. Non-ASCII string content MUST be emitted directly when the target text
   encoding can represent it; implementations MUST NOT ASCII-escape all
   non-ASCII content. Quotes, backslashes, and control characters MUST be
   escaped as required by JSON. Evidence: `ser/string-unicode` and
   `ser/string-escapes` in `golden/ext-json/vectors.json`.

## 4. Deserialization Contract

### 4.1 Integer materialization

Subject to the lexical precision scope in this section, every integer-valued JSON number token MUST be materialized as a bigint. Consumers MUST NOT observe
a `number | bigint` ambiguity for integer values.

1. Plain integer lexical tokens — `-?(0|[1-9]\d*)` — MUST become bigint values
   with every digit preserved exactly, including values outside the safe
   integer domain. Evidence: `des/over-safe-exact` and `des/huge-int-exact`.
2. The safe integer domain applies to exponent and decimal-point forms in
   specification version 0.1.0. Within that domain, integer-valued forms using exponent or decimal-point notation MUST become bigint. Evidence:
   `des/e-notation-int-becomes-bigint` (`1e3` → `1000`) and
   `des/decimal-point-int-becomes-bigint` (`1.0` → `1`).
3. Non-integer numeric values MUST remain floating-point numbers. Evidence:
   `des/float-stays-number` (`1.5` stays a number).
4. Strings, booleans, null, arrays, and objects MUST retain their ordinary JSON
   types and structure. Evidence: `des/null-and-bools`, `des/array-order`, and
   `des/nested-bigint`.
5. The treatment of exponent or decimal-point forms whose evaluated integer
   value is outside the safe integer domain is not specified in version 0.1.0:
   no golden vector currently captures that edge. This gap is a freeze question
   for M1.5. It is not permission to approximate plain integer lexical tokens,
   which MUST remain exact at arbitrary length.

### 4.2 No caller-selected typing

Implementations MUST NOT use object keys, field names, or caller preference to
decide whether an integer becomes bigint. Numeric typing is determined by the
numeric token and the RFC7807 exception in §7 only.

### 4.3 Key order after parsing

Parsing MUST preserve object key order as wire order in the resulting ordered
object representation, and the Tagged Descriptor of a parsed object MUST expose
keys in that same order. This is required for byte-observable round-trips and
contract comparison. Evidence: `ser/key-order-preserved` for the corresponding
serialization direction.

## 5. Serialization Contract

1. bigint values MUST serialize as bare JSON number tokens. For example,
   `42n → "42"`; a large value emits every digit exactly, as in
   `ser/bigint-over-safe` and `ser/bigint-huge`.
2. Implementations MUST NOT wrap bigint values in strings and MUST NOT emit a
   type wrapper or marker object.
3. number values MUST serialize as JSON number tokens. Integer-valued number
   inputs produce integer-looking tokens on the wire; when parsed again they
   follow §4 and materialize as bigint. This asymmetry is intentional: the wire
   carries numeric meaning, not the sender's runtime type history.
4. Strings, booleans, null, arrays, and objects MUST serialize as their ordinary
   strict JSON forms.
5. Serialization MUST preserve object key order. If the input object or ordered
   map iterates as `z`, `a`, `m`, the output member order MUST be `z`, `a`,
   `m`. Evidence: `ser/key-order-preserved`.
6. bigint values nested inside arrays and objects MUST use the same bare-number
   rule at every depth. Evidence: `ser/bigint-in-nested-array` and
   `ser/nested-deep`.

## 6. Strict Validation and Error Contract

### 6.1 Strict rejection

Parsing MUST reject malformed input rather than silently repairing it. In
particular, implementations:

1. MUST reject duplicate object keys at any depth. Native `JSON.parse`
   last-wins behavior is a wire-contract violation, not data. Evidence:
   `neg/duplicate-key` and `neg/duplicate-key-nested`.
2. MUST reject trailing commas in objects and arrays. Evidence:
   `neg/trailing-comma-object` and `neg/trailing-comma-array`.
3. MUST reject malformed input, including unterminated strings, truncated
   input, single-quoted object keys, leading-zero numbers, bare identifiers
   such as `undefined`, and empty input. Evidence: `neg/unterminated-string`,
   `neg/unexpected-end`, `neg/single-quotes`, `neg/leading-zero`,
   `neg/bare-identifier`, and `neg/empty-input`.

### 6.2 Error text

For validation failures controlled by the ext-json validator, the marker `ext-json:` and the message body after it are contractual. Engine-specific prefixes MUST NOT be contractual: the leading `SyntaxError:` seen in the
TypeScript reference implementation is an engine/runtime detail, not part of
the language-neutral contract.

Contractual duplicate-key errors carry the key and a source position in the
form `@N`; duplicate key position information is part of the captured golden
behavior. Example: `ext-json: duplicate key "a" @11` for `neg/duplicate-key`.
In version 0.1.0, exact positions are conformance-tested only at the positions
captured by the golden vectors, whose negative inputs are ASCII. Generalized
position semantics for non-ASCII input are not specified in this version.

Errors thrown by a lower-level JSON engine after ext-json validation has
finished MAY lack the `ext-json:` marker. For those errors only the fact that
parsing throws is contractual; their exact text is not contractual.

## 7. RFC7807 Problem-Details Exception

Exactly one integer exception exists, and it is shape-scoped, never key-scoped.

When an object carries `type`, `title`, and `detail` as strings, it is treated
as an RFC7807 problem-details shape. Inside that shape, an integer `status` MUST remain a number. The status is HTTP metadata, not a domain integer.

An integer `status` outside that shape MUST become bigint. Evidence:
`des/rfc7807-status-stays-number` and `des/status-elsewhere-stays-bigint`.

Serialization requires no special case: an integer status is already the same
bare JSON number token in both directions. Implementations MUST NOT extend the
exception to other keys, other objects, caller options, or a key-named `status`
outside the RFC7807 shape.

## 8. Tagged Descriptor Codec

Golden vectors and the conformance harness cannot store a language-native
bigint directly in JSON. They therefore use Tagged Descriptors. This codec is
small and shared by every language testee. The original seven primitive kinds below are closed and immutable; since version 0.2.0 the type-mapping surface additively registers `decimal`, `instant`, `vector`, and `bytea` descriptors in `harness/testee-protocol.md`. Ext-json testees never receive those additional kinds:

```json
{"k":"bigint","v":"9007199254740993"}
{"k":"number","v":1.5}
{"k":"string","v":"..."}
{"k":"bool","v":true}
{"k":"null"}
{"k":"array","v":[<descriptor>]}
{"k":"object","v":{"key":<descriptor>}}
```

1. A bigint descriptor carries `v` as a decimal digit string, exact and of
   arbitrary length. This string form exists only inside descriptors; it MUST
   NOT appear in ext-json wire payloads.
2. A number descriptor carries an IEEE754 double-equivalent value.
3. Array order is significant. Object key order is significant and represents
   wire order; insertion order is significant when materializing descriptor
   objects in languages with ordered maps.
4. The conformance transport additionally uses `{"k":"wire","v":"<json text>"}`
   to carry wire text. `wire` is a harness meta-descriptor, not an ext-json
   payload value kind.
5. A testee implements exactly this descriptor codec as a thin adapter. Parsing,
   serialization, validation, and error behavior under test MUST come from the
   implementation being measured, not from logic re-implemented inside the
   adapter.

The transport relationship is defined in `harness/testee-protocol.md`.

## 9. Conformance Vectors

The authoritative executable corpus is `golden/ext-json/vectors.json`. It is
extraction output and MUST NOT be hand-edited. The corpus uses 45 vectors:
20 serialization cases, 15 deserialization cases, and 10 negative cases.

Representative citations by contract family:

| contract family | vector ids |
|---|---|
| exact bigint serialization | `ser/bigint-over-safe`, `ser/bigint-huge`, `ser/bigint-negative-huge` |
| floats and primitive serialization | `ser/float-simple`, `ser/float-negative`, `ser/string-unicode`, `ser/string-escapes` |
| order and nesting | `ser/key-order-preserved`, `ser/nested-deep`, `ser/bigint-in-nested-array` |
| integer deserialization | `des/int-becomes-bigint`, `des/over-safe-exact`, `des/huge-int-exact` |
| exponent/decimal integer forms | `des/e-notation-int-becomes-bigint`, `des/decimal-point-int-becomes-bigint` |
| float preservation | `des/float-stays-number` |
| RFC7807 exception | `des/rfc7807-status-stays-number`, `des/status-elsewhere-stays-bigint` |
| strict rejection | `neg/duplicate-key`, `neg/trailing-comma-object`, `neg/leading-zero`, `neg/empty-input` |

Conformance comparison rules:

1. Serialization cases MUST compare the output wire text byte-exactly.
2. Deserialization cases MUST compare Tagged Descriptors structurally, with
   object key order significant.
3. Negative cases MUST compare the contractual error body from the `ext-json:`
   marker onward. Engine-specific prefixes are ignored by the runner.
4. A testee MUST NOT decide what is expected. It executes the requested
   operation and reports output or verbatim error text; judgment belongs to the
   conformance runner alone.

If this chapter and the golden corpus disagree, the disagreement is a contract
defect and MUST be reported rather than silently resolved by an implementation.

## 10. Non-Goals

Ext-JSON version 0.2.0 is not:

1. a string-wrapped bigint format — bigint string encoding exists only inside
   Tagged Descriptors, never in payload wire text;
2. a key-scoped typing system — no field name, including `status`, chooses a
   numeric type outside the RFC7807 shape rule;
3. an engine-specific error-text contract — prefixes such as `SyntaxError:` are
   not portable contract text;
4. a license to use plain `JSON.parse` on Primebrick wire payloads — native
   duplicate-key last-wins and floating-point integer corruption are exactly
   the failure modes this specification closes;
5. a general numeric-format specification for decimals, money, dates, or units;
6. a schema language, validation language, or API payload design contract;
7. a copy of the machine-readable vector corpus — the chapter cites vectors,
   while `golden/ext-json/vectors.json` remains their single authoritative
   representation.
