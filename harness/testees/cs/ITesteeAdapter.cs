// ITesteeAdapter.cs — the composite-host adapter contract (plan §7.1):
// every surface adapter shares only the transport plumbing in Program.cs
// and this execution shape. Zero judgment inside any adapter.
using System.Text.Json.Nodes;

internal interface ITesteeAdapter
{
    JsonNode? Execute(string op, JsonNode? input);
}
