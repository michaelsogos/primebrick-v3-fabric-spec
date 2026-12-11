# Divergence chapter — object key order

## The contract

Object key order is **significant** in the Primebrick wire contracts.
`spec/ext-json.md` §4.3: parsing MUST preserve object key order as wire
order in the resulting ordered object representation, and Tagged
Descriptors expose keys in that same order. The conformance harness compares
objects order-sensitively (`harness/testee-protocol.md` — deepEqual is
order-sensitive on object keys). Evidence: `ser/key-order-preserved`.

This is not pedantry: byte-observable round-trips, byte-comparison of served
`/meta` objects, and golden equality all depend on order being part of the
contract rather than an implementation accident.

## Where languages diverge

### Python — insertion order is guaranteed, but only since 3.7

Python `dict` preserves insertion order as a **language guarantee** since
Python 3.7 (it was a CPython implementation detail in 3.6). `json.loads`
builds dicts in wire order, so the natural mapping is conforming by
construction. Divergence traps:

- **Re-serialization through transformations**: any code that rebuilds an
  object by iterating over a *sorted* or *set-derived* key collection
  (e.g. `for k in sorted(obj)`, or merging through `{**a, **b}` with
  reordered operands) silently reorders keys. The contract forbids it.
- **`json.dumps(sort_keys=True)`** is a common "determinism" reflex — it is
  a contract violation here: wire order is the truth, not alphabetical
  order.

### C# — no order guarantee in the standard dictionary

`System.Collections.Generic.Dictionary<TKey,TValue>` does **not** guarantee
enumeration order — it happens to preserve insertion order in current
implementations until the first removal, but this is explicitly not
contractual and must never be relied on. `System.Text.Json` nodes
(`JsonObject`) preserve order in practice, but the typed deserialization
target determines what actually happens:

- Deserializing into `Dictionary<string, …>` or a POCO loses the wire
  order as a contractually visible property.
- A conforming port MUST use an order-preserving representation:
  `OrderedDictionary`, a `List<KeyValuePair<string,…>>`-based structure,
  or `JsonNode`/`JsonObject` handled order-preservingly end-to-end.
- LINQ transformations that materialize new dictionaries re-introduce the
  risk at every step — the port must treat key order as a value-carrying
  property, not a convenience.

## What a port MUST do

1. Parse objects into an order-preserving representation whose iteration
   order IS the wire order — in both directions.
2. Serialize objects in the stored order — never sorted, never hashed,
   never reordered for aesthetics or determinism reflexes.
3. In the harness testee, emit Tagged Descriptors whose object key order is
   wire order — the runner compares order-sensitively and any reordering is
   a conformance failure with byte-level evidence.
4. Treat any transformation pipeline step as suspect unless it provably
   preserves order — the burden of proof is on the transformation.
