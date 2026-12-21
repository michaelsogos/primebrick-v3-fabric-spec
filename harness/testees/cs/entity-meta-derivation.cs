// entity-meta-derivation.cs — thin entity-meta-derivation adapter (plan §7.1),
// the batch-12 end-user conformance surface. Two ops, one derivation chain:
//
//   entity-meta-derivation-run — the 66-case oracle op: materialize the
//     wire-shaped declaration document into attribute instances applied to a
//     fresh dynamic type (the exact mirror of the reference fixture
//     materializeEntityClass, which builds constructor functions imperatively),
//     derive through the REAL converted machinery, serialize verbatim.
//
//   entity-meta-derivation-attribute-proof — the end-user authoring proof:
//     the static FixtureEntity class declared with native C# attributes,
//     materialized through the reflection loader — the path real bricks use.
//
// Zero judgment: outcomes reported verbatim, refusals captured as contract
// ({thrown} — 41 of 66 oracle cases are refusals). Coverage expands
// failure-driven: declaration families without registration support surface
// as loud throws naming exactly what is missing.

using System;
using System.Reflection;
using System.Reflection.Emit;
using System.Text.Json.Nodes;
using PrimeBrick.Dal.Pg;
using PrimeBrick.Dal.Pg.Meta;

internal sealed class EntityMetaDerivationAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        switch (op)
        {
            case "entity-meta-derivation-attribute-proof":
            {
                object? outcome;
                try
                {
                    EntityMetaLoader.LoadEntityType(typeof(FixtureEntity));
                    var meta = EntityDecorators.GetEntityPersistenceMeta(typeof(FixtureEntity));
                    outcome = meta;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.ToString());
                    return new JsonObject
                    {
                        ["k"] = "entity-meta-derivation-outcome",
                        ["v"] = new JsonObject { ["thrown"] = $"{ex.GetType().Name}: {ex.Message}" },
                    };
                }
                return new JsonObject
                {
                    ["k"] = "entity-meta-derivation-outcome",
                    ["v"] = MetaSerializer.SerializeMeta(outcome),
                };
            }
            case "entity-meta-derivation-run":
            {
                object? outcome;
                try
                {
                    var type = EntityDeclMaterialization.Materialize(input?["decl"]);
                    var meta = EntityDecorators.GetEntityPersistenceMeta(type);
                    outcome = meta;
                }
                catch (Exception ex)
                {
                    return new JsonObject
                    {
                        ["k"] = "entity-meta-derivation-outcome",
                        ["v"] = new JsonObject { ["thrown"] = $"{ex.GetType().Name}: {ex.Message}" },
                    };
                }
                return new JsonObject
                {
                    ["k"] = "entity-meta-derivation-outcome",
                    ["v"] = MetaSerializer.SerializeMeta(outcome),
                };
            }
            default:
                throw new InvalidOperationException($"unknown op {op}");
        }
    }
}

/// <summary>
/// The declaration-materialization bridge — the exact mirror of
/// materializeEntityClass in tools/entity-meta-derivation-fixture.ts. The
/// reference builds constructor functions imperatively and applies decorator
/// calls in a canonical order; here a fresh dynamic type carries the identity
/// (unique store key per materialization, simple name verbatim) and attribute
/// instances carry the declaration data through the SAME registration core
/// the reflection path uses — one path, never a parallel construction.
/// Ordering mirrors the reference fixture line-by-line.
/// </summary>
internal static class EntityDeclMaterialization
{
    /// <summary>Materialize the wire-shaped declaration document and return
    /// the dynamic entity type, registered and ready for derivation.</summary>
    public static System.Type Materialize(JsonNode? declNode)
    {
        if (declNode is not JsonObject decl) throw new InvalidOperationException("entity-meta-derivation-run requires input.decl");
        var type = NewDynamicType("FixtureEntity");
        var schema = decl["schema"]?.GetValue<string>() ?? "fixture";

        foreach (var colNode in decl["columns"]?.AsArray() ?? new JsonArray())
        {
            if (colNode is not JsonObject col) continue;
            var propertyKey = col["property_key"]?.GetValue<string>() ?? throw new InvalidOperationException("column without property_key");

            if (col["calculated"] is not null) ThrowUnsupportedFamily("calculated", propertyKey);

            // the Column attribute instance — presence-tracked copies exactly
            // like the reference fixture's conditional options assembly.
            var column = new ColumnAttribute();
            if (col["sql_name"]?.GetValue<string>() is { } sqlName) column.SqlName = sqlName;
            if (col["pg_type"]?.GetValue<string>() is { } pgType) column.PgType = pgType;
            if (col["nullable"] is not null) column.Nullable = col["nullable"]!.GetValue<bool>();
            if (col["length"] is not null) column.Length = col["length"]!.GetValue<int>();
            if (col["write_mode"]?.GetValue<string>() is { } writeMode) column.WriteMode = writeMode;
            if (col["precision"] is not null) column.Precision = col["precision"]!.GetValue<int>();
            if (col["scale"] is not null) column.Scale = col["scale"]!.GetValue<int>();
            if (col["default_sql"]?.GetValue<string>() is { } defaultSql) column.DefaultSql = defaultSql;
            if (col["default_enum"]?.GetValue<string>() is { } defaultEnum)
            {
                // mirror of the fixture's ColumnDefault[key] lookup — the
                // converted ColumnDefault class carries the enum members as
                // const strings with verbatim names; an unknown key resolves
                // to absent, exactly like the reference's undefined index.
                var resolved = typeof(ColumnDefault).GetField(defaultEnum)?.GetValue(null) as string;
                if (resolved is not null) column.Default = resolved;
            }

            if (col["key"]?.GetValue<bool>() is true) EntityDecorators.RegisterKey(type, propertyKey, new KeyAttribute());
            EntityDecorators.RegisterColumn(type, propertyKey, column);
            if (col["unique"]?.GetValue<bool>() is true) EntityDecorators.RegisterUnique(type, propertyKey, new UniqueAttribute());
            if (col["unique_group"] is JsonObject ug)
            {
                EntityDecorators.RegisterUnique(type, propertyKey, new UniqueAttribute(
                    ug["name"]?.GetValue<string>() ?? "", ug["order"]?.GetValue<int>() ?? 0));
            }
            if (col["field_secured"]?.GetValue<bool>() is true)
            {
                var fs = new FieldSecuredAttribute();
                if (col["personal_data"]?.GetValue<bool>() is true) fs.PersonalData = true;
                EntityDecorators.RegisterFieldSecured(type, propertyKey, fs);
            }
            if (col["iana_of"]?.GetValue<string>() is { } ianaOf) EntityDecorators.RegisterIanaOf(type, propertyKey, new IanaOfAttribute(ianaOf));
            if (col["ref"]?.GetValue<string>() is { } refEntity) EntityDecorators.RegisterRef(type, propertyKey, new RefAttribute(refEntity));
            if (col["auditable"]?.GetValue<string>() is { } auditableWhat) EntityDecorators.RegisterAuditableField(type, propertyKey, new AuditableFieldAttribute(auditableWhat));
            if (col["clone"]?.GetValue<bool>() is true) EntityDecorators.RegisterCloneField(type, propertyKey, new CloneFieldAttribute());
            if (col["deletable"]?.GetValue<bool>() is true) EntityDecorators.RegisterDeletableField(type, propertyKey, new DeletableFieldAttribute());
            if (col["ownership_edge"]?.GetValue<string>() is { } ownership) EntityDecorators.RegisterOwnershipEdge(type, propertyKey, new OwnershipEdgeAttribute(ownership));
            if (col["reason_of"] is not null) EntityDecorators.RegisterReasonOf(type, propertyKey, new ReasonOfAttribute(col["reason_of"]!.GetValue<string>()));

            foreach (var family in new[]
            {
                "sequence", "partition", "retention", "index", "foreign_key",
            })
            {
                if (col[family] is not null) ThrowUnsupportedFamily(family, propertyKey);
            }
        }

        if (decl["unique_indexes"] is not null) ThrowUnsupportedFamily("unique-indexes", "<class>");
        if (decl["index_specs"] is not null) ThrowUnsupportedFamily("index-specs", "<class>");
        if (decl["partition_child_of"] is not null) ThrowUnsupportedFamily("partition-child-of", "<class>");
        if (decl["audit_trail"] is not null) ThrowUnsupportedFamily("audit-trail", "<class>");
        if (decl["events"] is not null) ThrowUnsupportedFamily("events", "<class>");

        var entity = new EntityAttribute(decl["table_name"]?.GetValue<string>() ?? throw new InvalidOperationException("decl without table_name"));
        if (decl["schema"]?.GetValue<string>() is { } declSchema) entity.Schema = declSchema;
        else entity.Schema = schema;
        EntityDecorators.RegisterEntity(type, entity);
        return type;
    }

    private static void ThrowUnsupportedFamily(string family, string key)
    {
        throw new NotImplementedException(
            $"declaration family '{family}' on '{key}' is not yet mirrored in the cs materialization bridge — " +
            "the batch-12 expansion is failure-driven and this case failure IS the work instruction");
    }

    /// <summary>A fresh empty dynamic type per materialization — the mirror of
    /// the reference's empty constructor function: unique Type identity keys
    /// the registration store per case, the simple name is verbatim wire
    /// contract (entityClassName, refusal texts), zero instance properties
    /// means zero implicit-column discoveries, exactly like the reference.</summary>
    private static System.Type NewDynamicType(string simpleName)
    {
        var assembly = AssemblyBuilder.DefineDynamicAssembly(
            new AssemblyName("EntityMetaFixture_" + Guid.NewGuid().ToString("N")), AssemblyBuilderAccess.Run);
        var module = assembly.DefineDynamicModule("fixture");
        var tb = module.DefineType(simpleName, TypeAttributes.Public | TypeAttributes.Class);
        return tb.CreateType()!;
    }
}
