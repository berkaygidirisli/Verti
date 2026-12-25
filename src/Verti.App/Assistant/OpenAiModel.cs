using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// Anything that speaks OpenAI's chat completions with tools: OpenAI, OpenRouter, Gemini, Ollama or LM Studio (on this
/// PC or the home server), or the owner's own agent behind such an address. `baseUrl` is the API root, e.g. http://192.168.1.20:11434/v1 or https://openrouter.ai/api/v1.
/// </summary>
public sealed class OpenAiModel(string baseUrl, string model, string? key) : IChatModel
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(3) }; // a big model on a small server is slow

    public async Task<Reply> Next(string system, IReadOnlyList<Turn> turns, IReadOnlyList<ToolSpec> tools, CancellationToken cancel)
    {
        var messages = new JsonArray { new JsonObject { ["role"] = "system", ["content"] = system } };
        foreach (var turn in turns)
        {
            switch (turn.Role)
            {
                case "user":
                    messages.Add(new JsonObject { ["role"] = "user", ["content"] = turn.Text });
                    break;
                case "assistant":
                    var calls = new JsonArray();
                    foreach (var c in turn.Calls ?? [])
                        calls.Add(new JsonObject { ["id"] = c.Id, ["type"] = "function", ["function"] = new JsonObject { ["name"] = c.Name, ["arguments"] = c.Args.GetRawText() } });
                    var said = new JsonObject { ["role"] = "assistant", ["content"] = turn.Text };
                    if (calls.Count > 0) said["tool_calls"] = calls; // an earlier answer has none, and an empty list is refused
                    messages.Add(said);
                    break;
                case "tool":
                    foreach (var (call, result) in turn.Results ?? [])
                        messages.Add(new JsonObject { ["role"] = "tool", ["tool_call_id"] = call.Id, ["content"] = result });
                    break;
            }
        }
        var body = new JsonObject { ["model"] = model, ["messages"] = messages, ["temperature"] = 0.2 };
        if (tools.Count > 0)
        {
            body["tools"] = new JsonArray(tools.Select(t => (JsonNode)new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject { ["name"] = t.Name, ["description"] = t.Description, ["parameters"] = JsonNode.Parse(t.Parameters.GetRawText()) },
            }).ToArray());
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, baseUrl.TrimEnd('/') + "/chat/completions") { Content = JsonContent.Create(body) };
        if (!string.IsNullOrEmpty(key)) request.Headers.Authorization = new("Bearer", key);
        HttpResponseMessage response;
        try { response = await Http.SendAsync(request, cancel); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancel.IsCancellationRequested)
        {
            throw new ChatException(Strings.T("Can't reach {0}.", baseUrl), ex);
        }
        using (response)
        {
            var text = await response.Content.ReadAsStringAsync(cancel);
            if (!response.IsSuccessStatusCode)
            {
                DebugLog.Write($"assistant server: {(int)response.StatusCode} {text[..Math.Min(text.Length, 500)]}");
                throw new ChatException(response.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden
                    ? Strings.T("The server refused the API key.")
                    : Strings.T("The AI server answered with an error ({0}).", (int)response.StatusCode));
            }
            return Parse(text);
        }
    }

    /// <summary>A chat completions answer: the first choice's text and tool calls.</summary>
    public static Reply Parse(string json)
    {
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("choices", out var choices) || choices.GetArrayLength() == 0
            || !choices[0].TryGetProperty("message", out var message)) throw new ChatException(Strings.T("The AI server sent an answer Verti doesn't understand."));
        var content = message.TryGetProperty("content", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString()! : "";
        var calls = new List<ToolCall>();
        if (message.TryGetProperty("tool_calls", out var tc) && tc.ValueKind == JsonValueKind.Array)
        {
            foreach (var call in tc.EnumerateArray())
            {
                if (!call.TryGetProperty("function", out var f) || !f.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String) continue;
                var args = f.TryGetProperty("arguments", out var a) ? a.ValueKind == JsonValueKind.String ? a.GetString() : a.GetRawText() : null;
                var id = call.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString()! : $"call_{calls.Count}";
                calls.Add(new ToolCall(id, n.GetString()!, Agent.ArgsObject(args)));
            }
        }
        return new Reply(content.Trim(), calls);
    }
}
