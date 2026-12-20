// schema-domain.cs — thin schema-domain adapter (plan §7.1): execute the
// declared scenario against the REAL converted implementation (SchemaDomainOps
// in PrimeBrick.Dal.Pg, generated class-A) plus the native ConnectionSession
// shell for the live-PG family, report outcomes verbatim. Zero judgment —
// the exact mirror of the python testee (harness/testees/py/
// schema-domain-testee.py), scenario per scenario.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Npgsql;
using PrimeBrick.Dal.Pg;

internal sealed class SchemaDomainAdapter : ITesteeAdapter
{
    public JsonNode? Execute(string op, JsonNode? input)
    {
        if (op != "schema-domain-run") throw new InvalidOperationException($"unknown op {op}");
        var outcome = ExecuteScenario(input);
        return new JsonObject { ["k"] = "schema-domain-outcome", ["v"] = outcome };
    }

    private static JsonObject ExecuteScenario(JsonNode? scenario)
    {
        var kind = scenario?["kind"]?.GetValue<string>() ?? "";
        var inp = scenario?["input"];
        SchemaDomainOps.ResetSchemaDomain();
        try
        {
            switch (kind)
            {
                case "configure":
                {
                    try
                    {
                        var domain = SchemaDomainOps.ConfigureSchemaDomain(
                            StringList(inp?["schemas"]),
                            inp?["sharedTables"] is null ? null : StringList(inp?["sharedTables"]));
                        return Returned(new JsonObject
                        {
                            ["primary"] = domain.primary,
                            ["allowed"] = new JsonArray(domain.allowed.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()),
                            ["sharedTables"] = new JsonArray(domain.sharedTables.OrderBy(x => x, StringComparer.Ordinal).Select(x => (JsonNode)JsonValue.Create(x)!).ToArray()),
                        });
                    }
                    catch (Exception ex)
                    {
                        return FormatThrown(ex);
                    }
                    finally
                    {
                        SchemaDomainOps.ResetSchemaDomain();
                    }
                }
                case "resolve":
                {
                    try
                    {
                        if (inp?["domainSchemas"] is not null)
                        {
                            SchemaDomainOps.ConfigureSchemaDomain(
                                StringList(inp?["domainSchemas"]),
                                inp?["sharedTables"] is null ? null : StringList(inp?["sharedTables"]));
                        }
                        var meta = new EntitySchemaMeta
                        {
                            tableSchema = inp?["tableSchema"]?.GetValue<string>(),
                            tableName = inp?["tableName"]?.GetValue<string>(),
                        };
                        var resolved = SchemaDomainOps.ResolveEntitySchema(meta);
                        return Returned(new JsonObject { ["resolved"] = resolved });
                    }
                    catch (Exception ex)
                    {
                        return FormatThrown(ex);
                    }
                    finally
                    {
                        SchemaDomainOps.ResetSchemaDomain();
                    }
                }
                case "connection":
                {
                    var connStr = Environment.GetEnvironmentVariable("DATABASE_URL")
                        ?? throw new InvalidOperationException("DATABASE_URL missing — fixture env undocumented");
                    using var conn = new NpgsqlConnection(ToNpgsqlConnectionString(connStr));
                    conn.Open();
                    try
                    {
                        ConnectionSession.Configure(
                            conn,
                            inp?["schemas"] is null ? null : StringList(inp?["schemas"]),
                            inp?["statementTimeoutMs"]?.GetValue<long>(),
                            inp?["applicationName"]?.GetValue<string>());
                        return Returned(new JsonObject
                        {
                            ["search_path"] = ConnectionSession.Show(conn, "search_path"),
                            ["statement_timeout"] = ConnectionSession.Show(conn, "statement_timeout"),
                            ["application_name"] = ConnectionSession.Show(conn, "application_name"),
                        });
                    }
                    finally
                    {
                        conn.Close();
                    }
                }
                default:
                    throw new InvalidOperationException($"unknown scenario kind {kind}");
            }
        }
        finally
        {
            SchemaDomainOps.ResetSchemaDomain();
        }
    }

    private static JsonObject Returned(JsonObject value) =>
        new() { ["kind"] = "returned", ["value"] = value };

    // thrown shape — the error name is the JS-side class name by contract;
    // the generated class name IS the reference name byte-exactly.
    private static JsonObject FormatThrown(Exception ex)
    {
        string? code = ex is SchemaDomainViolationError sdv ? sdv.code : null;
        return new JsonObject
        {
            ["kind"] = "thrown",
            ["error"] = $"{ex.GetType().Name}: {ex.Message}",
            ["error_code"] = code is null ? null : JsonValue.Create(code),
        };
    }

    // DATABASE_URL arrives in the postgres:// URL shape (the contract env
    // shared with the TS/python worlds); Npgsql's key=value parser does not
    // accept it — the adapter converts the transport shape honestly. No
    // judgment here: pure mechanical re-rendering of the same coordinates.
    private static string ToNpgsqlConnectionString(string url)
    {
        if (!url.StartsWith("postgres://", StringComparison.Ordinal) && !url.StartsWith("postgresql://", StringComparison.Ordinal)) return url;
        var uri = new Uri(url);
        var userInfo = uri.UserInfo.Split(':', 2);
        var user = userInfo.Length > 0 ? Uri.UnescapeDataString(userInfo[0]) : "";
        var password = userInfo.Length > 1 ? Uri.UnescapeDataString(userInfo[1]) : "";
        var database = uri.AbsolutePath.TrimStart('/');
        var port = uri.Port > 0 ? uri.Port : 5432;
        var b = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = port,
            Username = user,
            Password = password,
            Database = database,
        };
        return b.ConnectionString;
    }

    private static List<string> StringList(JsonNode? node)
    {
        if (node is not JsonArray arr) return new List<string>();
        return arr.Select(x => x?.GetValue<string>() ?? "").ToList();
    }
}
