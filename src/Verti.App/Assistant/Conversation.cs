using System.IO;
using System.Text.Json;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// What was said so far, so a request can follow the one before it ("and move it to Friday"). It goes on until the
/// owner starts a new chat, and is kept in `%AppData%\Verti\assistant-chat.json`, so it also goes on after Verti
/// restarts. Each request is sent to the model with all of this, so it is kept short: the newest `MaxExchanges`
/// requests, `MaxChars` in all, and an action's long result (a whole list, a card's code) cut to `MaxResultChars`.
/// Old requests fall off whole, never half: a model refuses an action's result without the call it answers.
/// </summary>
public sealed class Conversation
{
    public const int MaxExchanges = 12, MaxChars = 24_000, MaxResultChars = 2_000;

    private readonly string? _path;
    private List<Turn> _turns = [];

    /// <summary>`path` null keeps it in memory only (tests).</summary>
    public Conversation(string? path = null)
    {
        _path = path;
        if (path is null) return;
        try
        {
            if (File.Exists(path)) _turns = Trim([.. (JsonSerializer.Deserialize<List<Saved>>(File.ReadAllText(path)) ?? []).Select(FromSaved)]);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or ArgumentException)
        {
            DebugLog.Write($"assistant chat not read: {ex.Message}"); // a damaged file is only a forgotten chat
            _turns = [];
        }
    }

    public static string DefaultPath => Path.Combine(AppPaths.DataDir, "assistant-chat.json");

    /// <summary>The turns so far, oldest first: whole requests, each from the owner's words to the final answer.</summary>
    public IReadOnlyList<Turn> Turns => _turns;

    /// <summary>How many requests it holds.</summary>
    public int Count => _turns.Count(t => t.Role == "user");

    /// <summary>
    /// Adds a finished request (`Agent.Converse`'s `Exchange`), asked at `at`. The time goes in front of the
    /// owner's words, so the model can tell a moment ago from yesterday.
    /// </summary>
    public void Add(IReadOnlyList<Turn> exchange, DateTime at)
    {
        if (exchange.Count < 2 || exchange[0].Role != "user" || exchange[^1].Role != "assistant") return;
        _turns.Add(Turn.User($"[{at:yyyy-MM-dd HH:mm}] {exchange[0].Text}"));
        foreach (var turn in exchange.Skip(1))
        {
            _turns.Add(turn.Role switch
            {
                "tool" => Turn.ToolResults([.. (turn.Results ?? []).Select(r => (r.Call, Shorten(r.Result)))]),
                // The final answer: never empty, as a model refuses an empty turn ("Done." is what the owner saw).
                "assistant" when turn.Calls is not { Count: > 0 } && turn.Text.Length == 0 => Turn.Assistant("Done.", []),
                _ => turn,
            });
        }
        _turns = Trim(_turns);
        Save();
    }

    /// <summary>A new chat: the next request starts with nothing before it.</summary>
    public void Clear()
    {
        _turns = [];
        Save();
    }

    private static string Shorten(string result) =>
        result.Length <= MaxResultChars ? result : result[..MaxResultChars] + "… (the rest was dropped from the conversation: run the action again to see it all)";

    private static int Size(Turn t) =>
        t.Text.Length + (t.Calls?.Sum(c => c.Name.Length + c.Args.GetRawText().Length) ?? 0) + (t.Results?.Sum(r => r.Result.Length) ?? 0);

    /// <summary>Drops the oldest requests, whole, until what is left is within the limits (the newest always stays).</summary>
    private static List<Turn> Trim(List<Turn> turns)
    {
        var starts = Enumerable.Range(0, turns.Count).Where(i => turns[i].Role == "user").ToList();
        if (starts.Count == 0) return [];
        var from = Math.Max(0, starts.Count - MaxExchanges);
        while (from < starts.Count - 1 && turns.Skip(starts[from]).Sum(Size) > MaxChars) from++;
        return turns.GetRange(starts[from], turns.Count - starts[from]);
    }

    // ---------- The file ----------

    private sealed record SavedCall(string Id, string Name, JsonElement Args, string? Result = null);
    private sealed record Saved(string Role, string Text, List<SavedCall>? Calls = null);

    private static Saved ToSaved(Turn t) => new(t.Role, t.Text, t.Role == "tool"
        ? [.. (t.Results ?? []).Select(r => new SavedCall(r.Call.Id, r.Call.Name, r.Call.Args, r.Result))]
        : t.Calls is { Count: > 0 } ? [.. t.Calls.Select(c => new SavedCall(c.Id, c.Name, c.Args))] : null);

    private static Turn FromSaved(Saved s)
    {
        ToolCall Call(SavedCall c) => new(c.Id ?? throw new JsonException("a call without an id"), c.Name ?? throw new JsonException("a call without a name"),
            c.Args.ValueKind == JsonValueKind.Object ? c.Args.Clone() : Agent.Empty);
        return s.Role switch
        {
            "user" => Turn.User(s.Text ?? ""),
            "assistant" => Turn.Assistant(s.Text ?? "", [.. (s.Calls ?? []).Select(Call)]),
            "tool" => Turn.ToolResults([.. (s.Calls ?? []).Select(c => (Call(c), c.Result ?? ""))]),
            _ => throw new JsonException($"an unknown turn: {s.Role}"),
        };
    }

    private void Save()
    {
        if (_path is null) return;
        try
        {
            if (_turns.Count == 0) File.Delete(_path);
            else
            {
                var part = _path + ".part"; // written whole, then swapped in: a crash midway leaves the old chat
                File.WriteAllText(part, JsonSerializer.Serialize(_turns.Select(ToSaved)));
                File.Move(part, _path, overwrite: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { DebugLog.Write($"assistant chat not saved: {ex.Message}"); }
    }
}
