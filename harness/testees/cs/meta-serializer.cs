// meta-serializer.cs — harness-side deterministic serialization of the
// converted metadata carriers, the exact mirror of serializeMeta in
// tools/entity-meta-derivation-fixture.ts (the shared scenario path the
// reference extraction measures):
//
//   - object keys sorted in UTF-16 code-unit order — StringComparer.Ordinal
//     is the exact mirror of the reference `<` comparison on BMP keys;
//   - undefined-dropping mirrors as null-dropping — verified vacuous by the
//     golden corpus (zero explicit null positions across all 66 cases): the
//     derivation never emits null-valued fields, absence is the only null;
//   - function-dropping mirrors as System.Type-dropping — the reference
//     meta carries constructor functions (FK targets) the serializer drops;
//     the converted carriers hold the same references as Type instances;
//   - bigint mirrors as System.Numerics.BigInteger — tagged descriptor
//     {k:"bigint", v:decimal-digits}, the M1.5 frozen golden format;
//   - arrays keep insertion order; dictionaries sort their keys.
//
// The walker is reflection-based over the converted carriers' public instance
// fields — the carriers are field-shaped by conversion doctrine, and the
// serialization mirrors what JSON.stringify sees on the reference objects.

using System;
using System.Collections;
using System.Numerics;
using System.Reflection;
using System.Text.Json.Nodes;

internal static class MetaSerializer
{
    /// <summary>Sentinel marking values the serializer must DROP (the mirror
    /// of the reference function-drop) — never serialized, never null.</summary>
    private static readonly object Drop = new();

    /// <summary>Serialize a carrier-graph value exactly like the reference
    /// serializeMeta — the public entry never returns the drop sentinel.</summary>
    public static JsonNode? SerializeMeta(object? value)
    {
        var node = Serialize(value);
        return ReferenceEquals(node, Drop) ? null : (JsonNode?)node;
    }

    private static object? Serialize(object? value)
    {
        switch (value)
        {
            case null:
                return null;
            // function-drop mirror: constructor references held as Type instances.
            case System.Type:
                return Drop;
            case BigInteger bi:
                return new JsonObject { ["k"] = "bigint", ["v"] = bi.ToString(System.Globalization.CultureInfo.InvariantCulture) };
            case string s:
                return JsonValue.Create(s);
            case bool b:
                return JsonValue.Create(b);
            case int or long or short or byte or uint or ulong or ushort or sbyte:
                return JsonValue.Create(Convert.ToInt64(value, System.Globalization.CultureInfo.InvariantCulture));
            case double or float or decimal:
                // integral doubles print bare in the reference JSON.stringify —
                // System.Text.Json matches on integral values by construction.
                return JsonValue.Create(Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture));
            case IDictionary dict:
            {
                var keys = new System.Collections.Generic.List<string>();
                foreach (var k in dict.Keys) keys.Add((string)k);
                keys.Sort(System.StringComparer.Ordinal);
                var obj = new JsonObject();
                foreach (var k in keys)
                {
                    var inner = Serialize(dict[k]);
                    if (ReferenceEquals(inner, Drop)) continue;
                    if (inner is null) continue; // undefined-drop mirror
                    obj[k] = (JsonNode?)inner;
                }
                return obj;
            }
            case IEnumerable seq:
            {
                var arr = new JsonArray();
                foreach (var item in seq)
                {
                    var inner = Serialize(item);
                    arr.Add(ReferenceEquals(inner, Drop) ? null : (JsonNode?)inner);
                }
                return arr;
            }
            default:
            {
                // carrier frame — public instance fields, sorted, null-dropped.
                var obj = new JsonObject();
                var fields = value.GetType().GetFields(BindingFlags.Public | BindingFlags.Instance);
                var names = new System.Collections.Generic.List<string>();
                foreach (var f in fields) names.Add(f.Name);
                names.Sort(System.StringComparer.Ordinal);
                foreach (var name in names)
                {
                    var inner = Serialize(value.GetType().GetField(name)!.GetValue(value));
                    if (ReferenceEquals(inner, Drop)) continue;
                    if (inner is null) continue; // undefined-drop mirror
                    obj[name] = (JsonNode?)inner;
                }
                return obj;
            }
        }
    }
}
