using System.Text.Json;
using System.Text.Json.Nodes;

namespace Verti.Assistant;

/// <summary>An action a card offers the model (declared in its widget file): name, what it does, its JSON Schema.</summary>
public sealed record ToolSpec(string Name, string Description, JsonElement Parameters);

/// <summary>The model asking for an action: `Id` pairs it with its result.</summary>
public sealed record ToolCall(string Id, string Name, JsonElement Args);

/// <summary>
/// One turn of a conversation, the same for every kind of model: the owner's words (User), the model's reply with
/// any actions it asks for (Assistant), or what those actions did (Results, one per call, in order).
/// </summary>
public sealed record Turn(string Role, string Text, IReadOnlyList<ToolCall>? Calls = null, IReadOnlyList<(ToolCall Call, string Result)>? Results = null)
{
    public static Turn User(string text) => new("user", text);
    public static Turn Assistant(string text, IReadOnlyList<ToolCall> calls) => new("assistant", text, calls);
    public static Turn ToolResults(IReadOnlyList<(ToolCall, string)> results) => new("tool", "", null, results);
}

/// <summary>What the model answered: text for the owner, and the actions it wants done first (none = its final answer).</summary>
public sealed record Reply(string Text, IReadOnlyList<ToolCall> Calls);

/// <summary>A model the assistant can talk to: an OpenAI-compatible API (a service, an own server or agent) or Claude.</summary>
public interface IChatModel
{
    Task<Reply> Next(string system, IReadOnlyList<Turn> turns, IReadOnlyList<ToolSpec> tools, CancellationToken cancel);
}

/// <summary>The model can't be used: no key, server unreachable, nothing connected. `Message` is for the owner, translated.</summary>
public sealed class ChatException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// One request, start to end: the model answers, the actions it asks for run (on the page, through the cards' own
/// checks) and their results go back to it, until it answers without actions. At most `MaxRounds` rounds, so a
/// confused model can't loop.
/// </summary>
public static class Agent
{
    public const int MaxRounds = 6;

    public static async Task<string> Run(IChatModel model, string system, string request, IReadOnlyList<ToolSpec> tools,
        Func<ToolCall, Task<string>> runTool, CancellationToken cancel)
    {
        var turns = new List<Turn> { Turn.User(request) };
        for (var round = 0; round < MaxRounds; round++)
        {
            var reply = await model.Next(system, turns, tools, cancel);
            if (reply.Calls.Count == 0) return reply.Text;
            turns.Add(Turn.Assistant(reply.Text, reply.Calls));
            var results = new List<(ToolCall, string)>();
            foreach (var call in reply.Calls) // in order: "add a to-do, then check it off" must not race
            {
                cancel.ThrowIfCancellationRequested();
                results.Add((call, tools.Any(t => t.Name == call.Name)
                    ? await runTool(call)
                    : JsonSerializer.Serialize(new { error = $"There is no action called {call.Name}." })));
            }
            turns.Add(Turn.ToolResults(results));
        }
        // Out of rounds: one last answer, with no actions offered.
        var last = await model.Next(system, turns, [], cancel);
        return last.Text;
    }

    /// <summary>A tool's arguments as an object, whatever the model sent (a JSON string of one, or nothing).</summary>
    public static JsonElement ArgsObject(string? json)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(json)) return Empty;
            var node = JsonNode.Parse(json);
            if (node is JsonValue v && v.TryGetValue<string>(out var inner)) node = JsonNode.Parse(inner); // double-encoded
            return node is JsonObject ? JsonSerializer.SerializeToElement(node) : Empty;
        }
        catch (JsonException) { return Empty; }
    }

    public static readonly JsonElement Empty = JsonSerializer.SerializeToElement(new { });
}
