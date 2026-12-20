// sql-generation.cs — thin sql-generation adapter (plan §7.1), the CS-W03
// MG2 spec-first oracle. SPEC-FIRST STATE (2026-12-19): this adapter is the
// measurement instrument written BEFORE the implementation chain exists —
// the cs-sql.spec.ts contract is RED by construction and every case failure
// detail names exactly what is missing. Zero judgment here — when the chain
// lands this file becomes the exact mirror of the python testee
// (harness/testees/py/sql-testee.py): materialize tagged descriptors,
// delegate generation to the real converted implementation, report the
// transcript verbatim.
using System;
using System.Text.Json.Nodes;

internal sealed class SqlGenerationAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op != "sql-generate") throw new InvalidOperationException($"unknown op {op}");
        // THE SEAM — the honest missing-implementation enumeration. The C#
        // sql-generation chain does not exist yet: entity metadata
        // derivation (meta/entity-decorators conversion), the SELECT/WRITE
        // query builders (query/* conversion), the Repository operations
        // surface, and the recording-client capture machinery. Conversion
        // lands spec-driven: each case failure carrying this message IS the
        // work instruction, and the cases flip green one by one as the real
        // chain replaces this throw — never by adapting the measurement.
        throw new NotImplementedException(
            "sql-generation cs surface not implemented — the CS-W03 MG2 chain has not landed: " +
            "entity metadata derivation (entity-decorators), query builders (SELECT/WRITE), " +
            "Repository operations, recording-client capture. This RED is the spec-first oracle " +
            "driving the conversion order (specs/cs-sql.spec.ts).");
    }
}
