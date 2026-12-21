// Program.cs — composite conformance testee host (plan §7.1).
// Thin stdin/stdout adapter plumbing per harness/testee-protocol.md:
// JSON Lines transport, zero judgment — the runner alone decides. The
// adapter id arrives as argv[0] and selects the surface adapter; every
// adapter shares only this transport plumbing. System.Text.Json here is the
// harness protocol transport, never the implementation under test — the
// exact mirror of the python testee using stdlib json (plan §7.1).
using System;
using System.IO;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

internal static class Program
{
    private static readonly JsonSerializerOptions TransportOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
    };

    private static int Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("testee fatal: adapter id missing — usage: dotnet PrimeBrick.FabricSpec.Testees.dll <adapter-id>");
            return 2;
        }

        // piped stdio must carry unicode wire text byte-exactly regardless of
        // platform console defaults — the protocol is utf-8 by contract.
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);

        var adapterId = args[0];
        ITesteeAdapter? adapter = adapterId switch
        {
            "ext-json" => new ExtJsonAdapter(),
            "fabric-crypto" => new FabricCryptoAdapter(),
            "type-mapping" => new TypeMappingAdapter(),
            "schema-domain" => new SchemaDomainAdapter(),
            "sql-generation" => new SqlGenerationAdapter(),
            "entity-meta-derivation" => new EntityMetaDerivationAdapter(),
            _ => null,
        };
        if (adapter is null)
        {
            Console.Error.WriteLine($"testee fatal: unknown adapter id '{adapterId}'");
            return 2;
        }

        string? line;
        while ((line = Console.In.ReadLine()) is not null)
        {
            if (line.Trim().Length == 0) continue;
            JsonNode? req;
            try
            {
                req = JsonNode.Parse(line);
            }
            catch (JsonException)
            {
                continue;
            }
            if (req is not JsonObject reqObj) continue;
            // id passes through verbatim — the protocol carries string ids
            // ("ser/int-small"); never assume a shape, exactly like python.
            var id = reqObj["id"]?.DeepClone();
            var op = reqObj["op"]?.GetValue<string>() ?? "";
            var input = reqObj["input"];

            JsonObject resp = new();
            try
            {
                JsonNode? output = adapter.Execute(op, input);
                resp["id"] = id;
                resp["ok"] = true;
                resp["output"] = output;
            }
            catch (Exception ex)
            {
                // outcomes reported verbatim — the runner alone judges.
                resp["id"] = id;
                resp["ok"] = false;
                resp["error"] = $"{ex.GetType().Name}: {ex.Message}";
            }
            Console.Out.Write(resp.ToJsonString(TransportOptions) + "\n");
            Console.Out.Flush();
        }
        return 0;
    }
}
