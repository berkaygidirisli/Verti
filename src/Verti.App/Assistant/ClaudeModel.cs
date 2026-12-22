using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Beta.Messages;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// Claude through the Claude API (Anthropic's official SDK), with the owner's API key. A Claude Pro subscription can't
/// be used for this: only an API key from the Claude Console. Requests go out with server-side fallbacks on, so a
/// request a safety check declines is answered by the model Anthropic recommends for it instead of failing.
/// </summary>
public sealed class ClaudeModel(string model, string key) : IChatModel
{
    private readonly AnthropicClient _client = new() { ApiKey = key };

    public async Task<Reply> Next(string system, IReadOnlyList<Turn> turns, IReadOnlyList<ToolSpec> tools, CancellationToken cancel)
    {
        var messages = new List<BetaMessageParam>();
        foreach (var turn in turns)
        {
            switch (turn.Role)
            {
                case "user":
                    messages.Add(new BetaUserMessageParam { Content = turn.Text });
                    break;
                case "assistant":
                    List<BetaContentBlockParam> said = [];
                    if (turn.Text.Length > 0) said.Add(new BetaTextBlockParam { Text = turn.Text });
                    foreach (var c in turn.Calls ?? [])
                        said.Add(new BetaToolUseBlockParam { ID = c.Id, Name = c.Name, Input = ToDictionary(c.Args) });
                    if (said.Count > 0) messages.Add(new BetaAssistantMessageParam { Content = said }); // nothing said and nothing asked: an empty message is refused
                    break;
                case "tool":
                    List<BetaContentBlockParam> results = [.. (turn.Results ?? []).Select(r => (BetaContentBlockParam)new BetaToolResultBlockParam { ToolUseID = r.Call.Id, Content = r.Result })];
                    messages.Add(new BetaUserMessageParam { Content = results });
                    break;
            }
        }

        var parameters = new MessageCreateParams
        {
            Model = model,
            MaxTokens = 16384, // room for a card's code (my_card_build)
            System = system,
            Messages = messages,
            Tools = [.. tools.Select(t => (BetaToolUnion)new BetaTool
            {
                Name = t.Name,
                Description = t.Description,
                InputSchema = Schema(t.Parameters),
            })],
            // Short, everyday requests: a low effort answers quickly, which matters when the reply is spoken.
            OutputConfig = new BetaOutputConfig { Effort = Effort.Low },
            Betas = ["server-side-fallback-2026-07-01"],
            Fallbacks = new Default(),
        };

        BetaMessage response;
        try { response = await _client.Beta.Messages.Create(parameters, cancel); }
        catch (AnthropicUnauthorizedException ex) { throw new ChatException(Strings.T("The Claude API refused the API key."), ex); }
        catch (AnthropicRateLimitException ex) { throw new ChatException(Strings.T("The Claude API is busy or the account's limit is reached. Try again later."), ex); }
        catch (AnthropicApiException ex)
        {
            DebugLog.Write($"claude: {ex.Message}");
            throw new ChatException(Strings.T("The Claude API answered with an error."), ex);
        }
        catch (System.Net.Http.HttpRequestException ex) { throw new ChatException(Strings.T("Can't reach {0}.", "Claude"), ex); }

        if (response.StopReason == "refusal") return new Reply(Strings.T("Claude declined this request."), []);
        var text = string.Concat(response.Content.Select(b => b.TryPickText(out var t) ? t.Text : ""));
        var calls = response.Content.Select(b => b.TryPickToolUse(out var u) ? new ToolCall(u.ID, u.Name, JsonSerializer.SerializeToElement(u.Input)) : null)
            .OfType<ToolCall>().ToList();
        return new Reply(text.Trim(), calls);
    }

    private static Dictionary<string, JsonElement> ToDictionary(JsonElement obj) =>
        obj.ValueKind == JsonValueKind.Object ? obj.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone()) : [];

    /// <summary>A card's JSON Schema as the SDK's input schema (properties and required; the rest is in the descriptions).</summary>
    private static InputSchema Schema(JsonElement schema) => new()
    {
        Properties = schema.TryGetProperty("properties", out var p) ? ToDictionary(p) : [],
        Required = schema.TryGetProperty("required", out var r) && r.ValueKind == JsonValueKind.Array ? [.. r.EnumerateArray().Select(x => x.GetString()!)] : [],
    };
}
