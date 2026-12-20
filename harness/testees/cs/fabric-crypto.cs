// fabric-crypto.cs — thin fabric-crypto adapter (plan §7.1): materialize
// plain hex inputs, delegate to the REAL converted implementation in
// PrimeBrick.Sdk.Generated (+ its native crypto shells), report outcomes
// verbatim. Zero judgment here — the exact mirror of the TS reference
// testee (harness/testees/ts/crypto-testee.ts), op per op.
using System.Collections.Generic;
using System.Text.Json.Nodes;
using PrimeBrick.Core;
using PrimeBrick.Sdk;
using PrimeBrick.Sdk.Native;

internal sealed class FabricCryptoAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op == "derive")
        {
            var partA = input?["partA"]?.GetValue<string>() ?? "";
            var partB = input?["partB"]?.GetValue<string>() ?? "";
            var generation = input?["generation"]?.GetValue<double>() ?? 0;
            var key = MessageKeyDerivation.DeriveMessageKey(partA, partB, generation).GetAwaiter().GetResult();
            return new JsonObject { ["k"] = "hex", ["v"] = ByteBuf.ToHex(key) };
        }
        if (op == "seal")
        {
            // async shell seams complete synchronously (Task.FromResult crypto) —
            // GetResult is exact plumbing here, never a sync-over-async hazard.
            // fixed-iv deterministic sealing — the reference testee composes
            // the primitive manually exactly the same way (sealEnvelope proper
            // randomizes the iv by contract, so the oracle exercises the
            // composition: cipher → tag-append → ext-json wire, byte-exact).
            var key = ByteBuf.FromHex(input?["key_hex"]?.GetValue<string>() ?? "");
            var iv = ByteBuf.FromHex(input?["iv_hex"]?.GetValue<string>() ?? "");
            var generation = input?["generation"]?.GetValue<double>() ?? 0;
            var plaintext = input?["plaintext"]?.GetValue<string>() ?? "";
            var cipher = NativeCrypto.CreateCipheriv("aes-256-gcm", key, iv);
            var ciphertext = ByteBuf.Concat(cipher.Update(plaintext), cipher.Final());
            var sealedBytes = ByteBuf.Concat(ciphertext, cipher.GetAuthTag());
            var envelope = new ExtJsonObject
            {
                ["enc"] = 1.0,
                ["gen"] = generation,
                ["iv"] = ByteBuf.ToBase64Url(iv),
                ["data"] = ByteBuf.ToBase64Url(sealedBytes),
            };
            return new JsonObject { ["k"] = "wire", ["v"] = ExtJson.Stringify(envelope) };
        }
        if (op == "open")
        {
            var wire = input?["wire"]?.GetValue<string>() ?? "";
            var parsed = ExtJson.Parse(wire);
            // materialize the carrier from the tree — the TS reference casts
            // the parsed object structurally; the adapter performs that
            // materialization explicitly, thin plumbing never judgment.
            var tree = (ExtJsonObject)parsed!;
            var envelope = new MessageEnvelope
            {
                enc = AsDouble(tree.GetOrNull("enc")),
                gen = AsDouble(tree.GetOrNull("gen")),
                iv = (string)(tree.GetOrNull("iv") ?? ""),
                data = (string)(tree.GetOrNull("data") ?? ""),
            };
            var keys = new Dictionary<string, string>();
            if (input?["keys"] is JsonObject keysObj)
            {
                foreach (var kv in keysObj) keys[kv.Key] = kv.Value?.GetValue<string>() ?? "";
            }
            byte[]? Resolver(double generation)
            {
                var key = generation.ToString("0", System.Globalization.CultureInfo.InvariantCulture);
                return keys.TryGetValue(key, out var hex) ? ByteBuf.FromHex(hex) : null;
            }
            var opened = MessageEnvelopeOps.OpenEnvelope(envelope, Resolver).GetAwaiter().GetResult();
            var frame = new ExtJsonObject
            {
                ["p"] = opened.payload,
                ["h"] = opened.headers,
            };
            return new JsonObject { ["k"] = "wire", ["v"] = ExtJson.Stringify(frame) };
        }
        throw new System.InvalidOperationException($"unknown op '{op}'");
    }

    // ext-json integer widening — the codec carries integers as BigInteger
    // (exactness preservation, the surface contract); System.Numerics.BigInteger
    // is not IConvertible in the BCL, so the materialization widens explicitly.
    private static double AsDouble(object? v) => v switch
    {
        double d => d,
        System.Numerics.BigInteger bi => (double)bi,
        null => 0.0,
        _ => System.Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture),
    };
}
