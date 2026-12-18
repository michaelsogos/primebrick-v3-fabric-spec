// ext-json.cs — thin ext-json adapter (plan §7.1): materialize tagged
// descriptors, delegate to the REAL converted implementation in
// PrimeBrick.Core.Generated, report outcomes verbatim. Zero judgment here.
using System.Numerics;
using System.Text.Json.Nodes;
using PrimeBrick.Core;

internal sealed class ExtJsonAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op == "ser")
        {
            var wire = ExtJson.Stringify(Materialize(input));
            return new JsonObject { ["k"] = "wire", ["v"] = wire };
        }
        if (op == "des")
        {
            var wireText = input?["v"]?.GetValue<string>() ?? "";
            var value = ExtJson.Parse(wireText);
            return Describe(value);
        }
        throw new System.InvalidOperationException($"unknown op '{op}'");
    }

    // Tagged descriptor → converted-tree value. `bigint` descriptors carry
    // decimal digits as strings (the frozen golden format); insertion order
    // of object descriptors IS the intended wire order — the transport
    // JsonObject preserves it, the tree object keeps it contractually.
    private static object? Materialize(JsonNode? desc)
    {
        if (desc is not JsonObject obj) throw new System.InvalidOperationException("descriptor is not an object");
        var k = obj["k"]?.GetValue<string>() ?? throw new System.InvalidOperationException("descriptor without k");
        var v = obj["v"];
        return k switch
        {
            "bigint" => BigInteger.Parse(v!.GetValue<string>(), System.Globalization.CultureInfo.InvariantCulture),
            "number" => v!.GetValue<double>(),
            "string" => v!.GetValue<string>(),
            "bool" => v!.GetValue<bool>(),
            "null" => null,
            "array" => MaterializeArray(v as JsonArray),
            "object" => MaterializeObject(v as JsonObject),
            _ => throw new System.InvalidOperationException($"unknown descriptor kind: {k}"),
        };
    }

    private static object MaterializeArray(JsonArray? arr)
    {
        var list = new System.Collections.Generic.List<object?>();
        if (arr is null) return list;
        foreach (var item in arr) list.Add(Materialize(item));
        return list;
    }

    private static object MaterializeObject(JsonObject? obj)
    {
        var result = new ExtJsonObject();
        if (obj is null) return result;
        foreach (var kv in obj) result.Add(kv.Key, Materialize(kv.Value));
        return result;
    }

    // Converted-tree value → tagged descriptor. The tree discriminates
    // natively: BigInteger is the bigint analog, double the number analog —
    // no marker-class ceremony (the python shape was python-specific).
    private static JsonNode Describe(object? value)
    {
        switch (value)
        {
            case null:
                return new JsonObject { ["k"] = "null" };
            case bool b:
                return new JsonObject { ["k"] = "bool", ["v"] = b };
            case BigInteger bi:
                return new JsonObject { ["k"] = "bigint", ["v"] = bi.ToString(System.Globalization.CultureInfo.InvariantCulture) };
            case double d:
                return new JsonObject { ["k"] = "number", ["v"] = JsonValue.Create(d) };
            case string s:
                return new JsonObject { ["k"] = "string", ["v"] = s };
            case System.Collections.Generic.List<object?> arr:
            {
                var items = new JsonArray();
                foreach (var item in arr) items.Add(Describe(item));
                return new JsonObject { ["k"] = "array", ["v"] = items };
            }
            case ExtJsonObject obj:
            {
                var entries = new JsonObject();
                foreach (var key in obj.Keys) entries[key] = Describe(obj[key]);
                return new JsonObject { ["k"] = "object", ["v"] = entries };
            }
            default:
                throw new System.InvalidOperationException($"cannot describe value of type {value.GetType().Name}");
        }
    }
}
