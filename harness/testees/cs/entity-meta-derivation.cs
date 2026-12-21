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
        var fkTargets = new System.Collections.Generic.Dictionary<string, System.Type>();

        foreach (var colNode in decl["columns"]?.AsArray() ?? new JsonArray())
        {
            if (colNode is not JsonObject col) continue;
            var propertyKey = col["property_key"]?.GetValue<string>() ?? throw new InvalidOperationException("column without property_key");

            // calculated FIRST, the fixture order — and the also_physical
            // skip mirrors the reference control flow exactly: a pure
            // calculated column never reaches the physical registration.
            if (col["calculated"]?.GetValue<string>() is { } calcExpr)
            {
                EntityDecorators.RegisterCalculated(type, propertyKey, new CalculatedAttribute(calcExpr));
                if (col["also_physical"]?.GetValue<bool>() is not true) continue;
            }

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
            if (col["sequence"] is JsonObject seq)
            {
                var seqAttr = new SequenceFieldAttribute(seq["pattern"]?.GetValue<string>() ?? "");
                if (seq["step"]?.GetValue<string>() is { } step) seqAttr.Step = step;
                if (seq["start"]?.GetValue<string>() is { } start) seqAttr.Start = start;
                if (col["sequence_tz"]?.GetValue<string>() is { } seqTz) seqAttr.Tz = seqTz;
                EntityDecorators.RegisterSequenceField(type, propertyKey, seqAttr);
            }
            if (col["ref"]?.GetValue<string>() is { } refEntity) EntityDecorators.RegisterRef(type, propertyKey, new RefAttribute(refEntity));
            if (col["auditable"]?.GetValue<string>() is { } auditableWhat) EntityDecorators.RegisterAuditableField(type, propertyKey, new AuditableFieldAttribute(auditableWhat));
            if (col["clone"]?.GetValue<bool>() is true) EntityDecorators.RegisterCloneField(type, propertyKey, new CloneFieldAttribute());
            if (col["deletable"]?.GetValue<bool>() is true) EntityDecorators.RegisterDeletableField(type, propertyKey, new DeletableFieldAttribute());
            if (col["ownership_edge"]?.GetValue<string>() is { } ownership) EntityDecorators.RegisterOwnershipEdge(type, propertyKey, new OwnershipEdgeAttribute(ownership));
            if (col["partition"]?.GetValue<bool>() is true) EntityDecorators.RegisterPartition(type, propertyKey, new PartitionAttribute());
            if (col["retention"]?.GetValue<string>() is { } retention) EntityDecorators.RegisterRetention(type, propertyKey, new RetentionAttribute(retention));
            if (col["index"]?.GetValue<bool>() is true) EntityDecorators.RegisterIndex(type, propertyKey, new IndexAttribute());
            if (col["reason_of"] is not null) EntityDecorators.RegisterReasonOf(type, propertyKey, new ReasonOfAttribute(col["reason_of"]!.GetValue<string>()));
            if (col["foreign_key"] is not null)
            {
                // mirror of the fixture FK materialization — string form is
                // {table} shorthand; targets materialize once per cache key
                // inside this declaration, exactly like the reference Map.
                var fk = col["foreign_key"] is JsonValue fkScalar ? new JsonObject { ["table"] = fkScalar.DeepClone() } : (JsonObject)col["foreign_key"]!;
                var fkTable = fk["table"]?.GetValue<string>() ?? "";
                var fkPartitioned = fk["target_partitioned"]?.GetValue<bool>() is true;
                var fkNoKey = fk["target_no_key"]?.GetValue<bool>() is true;
                var cacheKey = $"{fkTable}|{(fkPartitioned ? "P" : "")}{(fkNoKey ? "K" : "")}";
                if (!fkTargets.TryGetValue(cacheKey, out var fkTarget))
                {
                    fkTarget = MaterializeFkTarget(fkTable, schema, fkPartitioned, fkNoKey);
                    fkTargets[cacheKey] = fkTarget;
                }
                EntityDecorators.RegisterForeignKey(type, propertyKey, new ForeignKeyAttribute(fkTarget));
            }


        }

        foreach (var uqNode in decl["unique_indexes"]?.AsArray() ?? new JsonArray())
        {
            if (uqNode is not JsonObject uq) continue;
            var attr = new UniqueIndexAttribute(uq["name"]?.GetValue<string>() ?? "");
            if (uq["where"]?.GetValue<string>() is { } uqWhere) attr.Where = uqWhere;
            if (uq["alive_only"] is not null) attr.AliveOnly = uq["alive_only"]!.GetValue<bool>();
            if (uq["nulls_not_distinct"] is not null) attr.NullsNotDistinct = uq["nulls_not_distinct"]!.GetValue<bool>();
            EntityDecorators.RegisterUniqueIndex(type, attr);
        }
        foreach (var ixNode in decl["index_specs"]?.AsArray() ?? new JsonArray())
        {
            if (ixNode is not JsonObject ix) continue;
            var columns = new System.Collections.Generic.List<object?>();
            foreach (var colEntry in ix["columns"]?.AsArray() ?? new JsonArray())
            {
                // union-member normalization mirror — string entries pass
                // verbatim, object entries become IndexSpecColumn carriers.
                if (colEntry is JsonValue) columns.Add(colEntry!.GetValue<string>());
                else if (colEntry is JsonObject spec)
                {
                    var frame = new IndexSpecColumn { name = spec["name"]?.GetValue<string>() ?? "" };
                    if (spec["sort"]?.GetValue<string>() is { } s) frame.sort = s;
                    if (spec["nulls"]?.GetValue<string>() is { } n) frame.nulls = n;
                    columns.Add(frame);
                }
            }
            EntityDecorators.RegisterIndexSpec(
                type,
                ix["name"]?.GetValue<string>(),
                columns,
                ix["where"]?.GetValue<string>());
        }
        if (decl["partition_child_of"] is JsonObject pc)
        {
            // mirror of materializeChildOfParent — uuid key+column, code text,
            // partitioned ts axis; Entity skipped when parent_not_entity.
            var parentTable = pc["parent_table"]?.GetValue<string>() ?? "";
            var parent = NewDynamicType($"Parent_{parentTable}");
            EntityDecorators.RegisterKey(parent, "uuid", new KeyAttribute());
            EntityDecorators.RegisterColumn(parent, "uuid", new ColumnAttribute { SqlName = "uuid", PgType = "uuid" });
            EntityDecorators.RegisterColumn(parent, "code", new ColumnAttribute { SqlName = "code", PgType = "text" });
            EntityDecorators.RegisterColumn(parent, "ts", new ColumnAttribute { SqlName = "ts", PgType = "timestamptz" });
            EntityDecorators.RegisterPartition(parent, "ts", new PartitionAttribute());
            if (pc["parent_not_entity"]?.GetValue<bool>() is not true)
            {
                EntityDecorators.RegisterEntity(parent, new EntityAttribute(parentTable) { Schema = schema });
            }
            var pcAttr = new PartitionChildOfAttribute(parent, pc["ref"]?.GetValue<string>() ?? "");
            if (pc["parent_ref"]?.GetValue<string>() is { } parentRef) pcAttr.ParentRef = parentRef;
            EntityDecorators.RegisterPartitionChildOf(type, pcAttr);
        }
        if (decl["audit_trail"]?.GetValue<bool>() is true) EntityDecorators.RegisterAuditTrail(type, new AuditTrailAttribute());

        var entity = new EntityAttribute(decl["table_name"]?.GetValue<string>() ?? throw new InvalidOperationException("decl without table_name"));
        if (decl["schema"]?.GetValue<string>() is { } declSchema) entity.Schema = declSchema;
        else entity.Schema = schema;
        if (decl["events"] is JsonValue eventsValue && eventsValue.TryGetValue<bool>(out var eventsBool))
        {
            if (eventsBool is false) entity.EventsDisabled = true;
        }
        else if (decl["events"] is JsonObject eventsObj)
        {
            var except = new System.Collections.Generic.List<string>();
            foreach (var action in eventsObj["except"]?.AsArray() ?? new JsonArray())
            {
                if (action is not null) except.Add(action.GetValue<string>());
            }
            entity.EventsExcept = except.ToArray();
        }
        EntityDecorators.RegisterEntity(type, entity);
        return type;
    }

    private static void ThrowUnsupportedFamily(string family, string key)
    {
        throw new NotImplementedException(
            $"declaration family '{family}' on '{key}' is not yet mirrored in the cs materialization bridge — " +
            "the batch-12 expansion is failure-driven and this case failure IS the work instruction");
    }

    /// <summary>Mirror of the fixture's materializeFkTarget — the target type
    /// named Target_{table}, uuid key+column unless noKey, partitioned ts axis
    /// when declared, Entity registration always (targets are entities).</summary>
    private static System.Type MaterializeFkTarget(string tableName, string schema, bool partitioned, bool noKey)
    {
        var target = NewDynamicType($"Target_{tableName}");
        if (!noKey)
        {
            EntityDecorators.RegisterKey(target, "uuid", new KeyAttribute());
            EntityDecorators.RegisterColumn(target, "uuid", new ColumnAttribute { SqlName = "uuid", PgType = "uuid" });
        }
        if (partitioned)
        {
            EntityDecorators.RegisterColumn(target, "ts", new ColumnAttribute { SqlName = "ts", PgType = "timestamptz" });
            EntityDecorators.RegisterPartition(target, "ts", new PartitionAttribute());
        }
        EntityDecorators.RegisterEntity(target, new EntityAttribute(tableName) { Schema = schema });
        return target;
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
