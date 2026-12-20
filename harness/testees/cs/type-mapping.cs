// type-mapping.cs — thin type-mapping adapter (plan §7.1): materialize the
// descriptor vocabulary, delegate to the REAL shell implementation in
// PrimeBrick.Dal.Pg TypeMap, report outcomes verbatim. Zero judgment here —
// the exact mirror of the python testee (harness/testees/py/
// type-mapping-testee.py), section per section.
//
// Descriptor doctrine (ratified in the plan): number→double, bigint→
// BigInteger, decimal→BigDecimal, instant→UTC DateTimeOffset, bytea→byte[],
// vector→Vector, object→ExtJsonObject (the fabric order-preserving object),
// array→List<object?>.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using BigInteger = System.Numerics.BigInteger;
using System.Text.Json.Nodes;
using PrimeBrick.Core;
using PrimeBrick.Dal.Pg;
using PrimeBrick.Decimal;

internal sealed class TypeMappingAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op != "type-map") throw new InvalidOperationException($"unsupported op {op}");
        var section = input?["section"]?.GetValue<string>() ?? "";
        switch (section)
        {
            case "driver":
            {
                // JSON null surfaces as C# null in STJ.Nodes — unknown/absent
                // oid falls back to the unregistered-parser path, mirroring
                // the python `inp.get("oid") or 999999` exactly.
                var oid = input?["oid"]?.GetValue<int>() ?? 999999;
                var pgType = input?["pg_type"]?.GetValue<string>() ?? "";
                var wire = input?["wire"]?.GetValue<string>() ?? "";
                var tz = input?["tz"]?.GetValue<string>();
                return DescribeResult(TypeMap.DriverParse(oid, pgType, wire, tz));
            }
            case "hydrate":
                return DescribeResult(TypeMap.Hydrate(
                    input?["pg_type"]?.GetValue<string>() ?? "",
                    Materialize(input?["input"])));
            case "param":
                return DescribeResult(TypeMap.ToParam(
                    input?["pg_type"]?.GetValue<string>() ?? "",
                    Materialize(input?["input"])));
            case "wire":
                return DescribeResult(TypeMap.ToWire(Materialize(input?["input"])));
            case "neg":
            {
                try
                {
                    var raw = input?["input"];
                    var text = raw is JsonValue jv && jv.TryGetValue<string>(out var sv) ? sv : raw?.ToJsonString() ?? "";
                    TypeMap.Dec(text);
                    // accepted — the runner fails it as "expected rejection"
                    return new JsonObject { ["k"] = "type-value", ["v"] = new JsonObject { ["k"] = "null" } };
                }
                catch (Exception ex)
                {
                    return new JsonObject { ["k"] = "type-error", ["v"] = $"{ex.GetType().Name}: {ex.Message}" };
                }
            }
            default:
                throw new InvalidOperationException($"unknown section {section}");
        }
    }

    private static JsonObject DescribeResult(object? value) =>
        new() { ["k"] = "type-value", ["v"] = Describe(value) };

    // JS toISOString shape — always milliseconds, always Z.
    private static string IsoMillis(DateTimeOffset dto)
    {
        var utc = dto.ToUniversalTime();
        return utc.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
    }

    private static JsonNode Describe(object? value)
    {
        switch (value)
        {
            case null: return new JsonObject { ["k"] = "null" };
            case bool b: return new JsonObject { ["k"] = "bool", ["v"] = b };
            case BigDecimal bd:
                return new JsonObject { ["k"] = "decimal", ["v"] = bd.ToString() + "d" };
            case DateTimeOffset dto:
                return new JsonObject { ["k"] = "instant", ["v"] = IsoMillis(dto) };
            case Vector vec:
            {
                var arr = new JsonArray();
                foreach (var x in vec.Values) arr.Add(x);
                return new JsonObject { ["k"] = "vector", ["v"] = arr };
            }
            case byte[] bytes:
                return new JsonObject { ["k"] = "bytea", ["v"] = Convert.ToBase64String(bytes) };
            case BigInteger bi:
                return new JsonObject { ["k"] = "bigint", ["v"] = bi.ToString(CultureInfo.InvariantCulture) };
            case double d:
                return new JsonObject { ["k"] = "number", ["v"] = d };
            case string s:
                return new JsonObject { ["k"] = "string", ["v"] = s };
            case List<object?> list:
            {
                var arr = new JsonArray();
                foreach (var item in list) arr.Add(Describe(item));
                return new JsonObject { ["k"] = "array", ["v"] = arr };
            }
            case ExtJsonObject obj:
            {
                var jo = new JsonObject();
                foreach (var key in obj.Keys) jo[key] = Describe(obj.GetOrNull(key));
                return new JsonObject { ["k"] = "object", ["v"] = jo };
            }
            default:
                throw new InvalidOperationException($"cannot describe value of type {value.GetType().Name}");
        }
    }

    private static object? Materialize(JsonNode? node)
    {
        if (node is not JsonObject desc) return null;
        var k = desc["k"]?.GetValue<string>() ?? "null";
        var v = desc["v"];
        switch (k)
        {
            case "null": return null;
            case "bigint": return BigInteger.Parse(v?.GetValue<string>() ?? "0", CultureInfo.InvariantCulture);
            case "number": return v is JsonValue nv && nv.TryGetValue<double>(out var d) ? d : 0.0;
            case "string": return v?.GetValue<string>() ?? "";
            case "bool": return v is JsonValue bv && bv.TryGetValue<bool>(out var b) && b;
            case "decimal":
            {
                var s = v?.GetValue<string>() ?? "0";
                return TypeMap.Dec(s.EndsWith("d", StringComparison.Ordinal) ? s.Substring(0, s.Length - 1) : s);
            }
            case "instant":
                return DateTimeOffset.Parse(v?.GetValue<string>() ?? "", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind).ToUniversalTime();
            case "vector":
            {
                var items = new List<double>();
                if (v is JsonArray arr)
                    foreach (var item in arr)
                        if (item is not null) items.Add(item.GetValue<double>());
                return new Vector(items);
            }
            case "bytea": return Convert.FromBase64String(v?.GetValue<string>() ?? "");
            case "array":
            {
                var list = new List<object?>();
                if (v is JsonArray arr)
                    foreach (var item in arr) list.Add(Materialize(item));
                return list;
            }
            case "object":
            {
                var obj = new ExtJsonObject();
                if (v is JsonObject jo)
                    foreach (var kv in jo) obj[kv.Key] = Materialize(kv.Value);
                return obj;
            }
            default:
                throw new InvalidOperationException($"unknown descriptor kind: {k}");
        }
    }
}
