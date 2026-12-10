# Testee Protocol v0 — the contract every language testee satisfies

> The conformance harness (one central runner) drives a per-language
> subprocess — the **testee** — over stdin/stdout. The testee is a thin
> adapter over the language's implementation of the surface under test.
> It never decides what is expected: it executes and reports. Judgment
> belongs to the runner alone.

## Transport

- One testee process per surface run, spawned by the runner.
- Batch mode: **JSON Lines** — one request per line on stdin, one response
  per line on stdout. Order is irrelevant; matching is by `id`.
- The testee MUST exit 0 after stdin closes, whatever happened case-wise.
  A crash is itself a conformance signal the runner records.

## Requests

```json
{"id":"ser/int-small","op":"ser","input":{"k":"object","v":{"v":{"k":"number","v":42}}}}
{"id":"des/huge-int-exact","op":"des","input":{"k":"wire","v":"{\"v\":123456789012345678901234567890}"}}
{"id":"neg/duplicate-key","op":"des","input":{"k":"wire","v":"{\"a\":1,\"a\":2}"}}
```

- `op:"ser"` — `input` is a **tagged descriptor**. The testee materializes
  it into native values (a `bigint` descriptor becomes the language's
  arbitrary/64-bit integer type — never a float), serializes with the
  implementation under test, responds with the wire bytes.
- `op:"des"` — `input` is `{"k":"wire","v":"<json text>"}`. The testee
  parses with the implementation under test and responds with the tagged
  descriptor of the resulting value.
- Negative cases are sent as ordinary `des` ops — the testee does not know
  they are expected to fail. It reports outcomes, never expectations.

## Responses

```json
{"id":"ser/int-small","ok":true,"output":{"k":"wire","v":"{\"v\":42}"}}
{"id":"des/huge-int-exact","ok":true,"output":{"k":"object","v":{"v":{"k":"bigint","v":"123456789012345678901234567890"}}}}
{"id":"neg/duplicate-key","ok":false,"error":"SyntaxError: ext-json: duplicate key \"a\" @11"}
```

- ser success: `output` is `{"k":"wire","v":"<exact bytes>"}`.
- des success: `output` is the tagged descriptor of the parsed value,
  object keys in wire order.
- failure (either op): `ok:false` plus `error` — the implementation's own
  error text, verbatim. The runner decides how much of it is contractual.

## Tagged descriptor codec (shared contract, small and additively extensible)

```
{"k":"bigint","v":"9007199254740993"}  — decimal digit string, exact, arbitrary length
{"k":"number","v":1.5}                 — IEEE754 double (the language's float type)
{"k":"string","v":"..."}  {"k":"bool","v":true}  {"k":"null"}
{"k":"array","v":[<desc>,...]}         — order significant
{"k":"object","v":{"key":<desc>,...}}  — insertion order significant (wire order)
{"k":"decimal","v":"12.3400d"}          — exact decimal, self-describing wire string
{"k":"instant","v":"2025-03-15T10:30:00.000Z"} — UTC instant, ISO 8601
{"k":"vector","v":[1.5,2.5]}            — numeric embedding components
{"k":"bytea","v":"aGk="}                — bytes, base64
```

The original seven primitive kinds are immutable. The four type-mapping kinds
(`decimal`, `instant`, `vector`, `bytea`) are additive: older ext-json testees
never receive them; type-mapping testees must materialize them natively.

A testee implements exactly this codec for its language. Anything beyond
it — serialization, parsing, validation — is the implementation under
test and must come from the ported libraries, not be re-implemented in
the adapter.
