// schema-diff-evolution.cs — thin schema-diff-evolution adapter, the exact
// mirror of the python testee (harness/testees/py/schema-diff-evolution-testee.py)
// and the rs mirror (harness/testees/rs/schema-diff-evolution.rs): execute the
// wire-shaped declaration set plus the synthetic database snapshot document
// through the REAL converted schema-diff machinery — materialize, derive,
// entity snapshot, compare against the NON-empty database, emit the SQL patch
// bytes — report outcomes verbatim. Zero judgment.
//
// PORT-GAP NOTE (wave feat-schema-diff-evolution-plane): at mirror-writing
// time the C# port does not yet expose the schema-diff pipeline (the
// creation-plane ddl-generation surface itself is unmeasured cs-side). This
// adapter is the measurement contract the cs lane implements against: the
// lane ports the chain, wires this adapter in Program.cs, measures, and only
// then registers the surface in build-compliance.ts — measurement before
// registration, never the reverse (RS-W54 doctrine).
//
// Volatile generatedAt is normalized adapter-side to "NORMALIZED" — the clock
// is noise, never contract (same doctrine as the reference extraction).

using System;
using System.Text.Json.Nodes;
using PrimeBrick.Dal.Pg;
using PrimeBrick.Dal.Pg.Meta;

internal sealed class SchemaDiffEvolutionAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op != "schema-diff-evolution-run") throw new InvalidOperationException($"unknown op {op}");
        var outcome = ExecuteEvolution(input);
        return new JsonObject { ["k"] = "schema-diff-evolution-outcome", ["v"] = outcome };
    }

    private static JsonNode ExecuteEvolution(JsonNode? input)
    {
        // the real chain, step per step — the same composition the reference
        // testee drives: materialize+derive per decl, entity snapshot over
        // the meta set, compare vs the synthetic database document, emit the
        // patch. Every step is the REAL converted machinery; the adapter
        // composes, never reimplements.
        var decls = input?["decls"] as JsonArray ?? new JsonArray();
        var metas = new JsonArray();
        foreach (var decl in decls)
        {
            try
            {
                var meta = SchemaDiffOps.MaterializeAndDerive(decl!.DeepClone() as JsonObject);
                metas.Add(meta);
            }
            catch (Exception ex)
            {
                return new JsonObject { ["thrown"] = FormatThrownText(ex) };
            }
        }

        var database = input?["database"] as JsonObject ?? new JsonObject();
        var dbSnap = new JsonObject
        {
            ["version"] = 1,
            ["generatedAt"] = "2026-01-01T00:00:00.000Z",
            ["source"] = "database",
            ["capturesDefaults"] = true,
            ["tables"] = database["tables"]?.DeepClone(),
        };

        var snap = SchemaDiffOps.BuildEntitySnapshot(metas);
        var diff = SchemaDiffOps.CompareSnapshots(snap, dbSnap);
        // volatile normalization — the clock is noise, never contract.
        diff["generatedAt"] = "NORMALIZED";
        var patch = SchemaDiffOps.BuildSqlPatchFromMetaDiff(snap, diff);
        return new JsonObject
        {
            ["diff"] = diff,
            ["patch"] = patch,
        };
    }

    private static string FormatThrownText(Exception ex)
    {
        // the byte-exact refusal text with the TS error-class prefix the
        // contract freezes — the exact mirror of the python ts_prefix
        // vocabulary (ext-json-testee.py:34).
        var typeName = ex.GetType().Name;
        var prefix = typeName switch
        {
            "TypeError" or "ArgumentException" => "TypeError",
            _ => "Error",
        };
        return $"{prefix}: {ex.Message}";
    }
}
