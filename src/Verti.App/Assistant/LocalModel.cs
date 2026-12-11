using System.Text;
using System.Text.Json;
using LLama;
using LLama.Common;
using LLama.Native;
using LLama.Sampling;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// A GGUF model run inside Verti with LLamaSharp (llama.cpp), on the GPU through Vulkan when there is one, else the
/// CPU. Small open models are unreliable at free-form tool calling, and each family writes tool calls its own way, so
/// every model gets the same plain protocol instead: it answers with one JSON object,
/// <c>{"calls":[{"name":…,"args":{…}}],"say":"…"}</c>, and a grammar makes it unable to write anything else
/// (so the JSON always parses and only the offered action names can appear). The model's own chat template frames
/// the conversation, so any instruct model file works.
/// </summary>
public sealed class LocalModel(string path) : IChatModel, IDisposable
{
    /// <summary>Where the system prompt turns from what stays the same (the guide) to what changes (the time, the pages).</summary>
    public const string MomentMarker = "\n\n## Now\n";
    private const int MaxTokens = 768;

    private static bool _configured;
    private LLamaWeights? _weights;
    private LLamaContext? _context;
    private LLamaBatch? _batch;
    // What the context holds now, token by token. A new prompt only has to be read from where it differs: the guide
    // and the actions (most of it) are read once, and each round of a request only adds the last results.
    private readonly List<LLamaToken> _held = [];
    private readonly SemaphoreSlim _one = new(1, 1);
    public string Path => path;

    public async Task<Reply> Next(string system, IReadOnlyList<Turn> turns, IReadOnlyList<ToolSpec> tools, CancellationToken cancel)
    {
        await _one.WaitAsync(cancel);
        try
        {
            await Load(cancel);
            var template = new LLamaTemplate(_weights!) { AddAssistant = true };
            template.Add("system", SystemText(system, tools));
            foreach (var turn in turns)
            {
                switch (turn.Role)
                {
                    case "user": template.Add("user", turn.Text); break;
                    case "assistant": template.Add("assistant", Encode(turn.Text, turn.Calls ?? [])); break;
                    case "tool": template.Add("user", Results(turn.Results ?? [])); break;
                }
            }
            var past = await Read(Encoding.UTF8.GetString(template.Apply()), MaxTokens, cancel);

            using var sampling = new DefaultSamplingPipeline { Temperature = 0.2f, Grammar = new Grammar(GrammarFor(tools), "root") };
            var decoder = new StreamingTokenDecoder(_context!);
            var text = new StringBuilder();
            for (var i = 0; i < MaxTokens; i++)
            {
                cancel.ThrowIfCancellationRequested();
                var token = sampling.Sample(_context!.NativeHandle, _batch!.TokenCount - 1);
                if (token.IsEndOfGeneration(_weights!.Vocab)) break;
                decoder.Add(token);
                text.Append(decoder.Read());
                _batch.Clear();
                _batch.Add(token, past++, LLamaSeqId.Zero, true);
                _held.Add(token);
                if (await _context.DecodeAsync(_batch, cancel) != DecodeResult.Ok) { Forget(); throw new ChatException(Strings.T("The AI model file couldn't be loaded.")); }
            }
            return Decode(text.ToString(), turns.Count);
        }
        catch (OperationCanceledException) { Forget(); throw; } // stopped halfway: what the context holds is unknown
        finally { _one.Release(); }
    }

    /// <summary>
    /// Loads the model ahead of the request (while the owner is still speaking) and, with the actions of the last
    /// request, reads the guide and the actions, so the request itself only has to read its own words.
    /// </summary>
    public async Task Warm(string system, IReadOnlyList<ToolSpec>? tools)
    {
        await _one.WaitAsync();
        try
        {
            await Load(CancellationToken.None);
            if (tools is null) return;
            var at = system.IndexOf(MomentMarker, StringComparison.Ordinal);
            var template = new LLamaTemplate(_weights!) { AddAssistant = false };
            template.Add("system", SystemText(at < 0 ? system : system[..at], tools));
            var prompt = Encoding.UTF8.GetString(template.Apply());
            // Only the part before the end of the system turn: that is what the next request starts with.
            var end = prompt.LastIndexOf(Protocol(tools).TrimEnd(), StringComparison.Ordinal);
            if (end > 0) await Read(prompt[..(end + Protocol(tools).TrimEnd().Length)], 0, CancellationToken.None);
        }
        catch (Exception ex) when (ex is not OperationCanceledException) { DebugLog.Write($"llama warm: {ex.Message}"); Forget(); }
        finally { _one.Release(); }
    }

    /// <summary>The guide, then the actions (both the same from request to request), then the moment.</summary>
    private static string SystemText(string system, IReadOnlyList<ToolSpec> tools)
    {
        var at = system.IndexOf(MomentMarker, StringComparison.Ordinal);
        return at < 0
            ? system + "\n\n" + Protocol(tools)
            : system[..at] + "\n\n" + Protocol(tools) + system[at..].TrimStart('\n');
    }

    /// <summary>
    /// Puts `prompt` in the context, reading only the tokens after what it already holds of it. Returns the position
    /// after it; the batch then holds the last token with its logits, ready to sample from.
    /// </summary>
    private async Task<int> Read(string prompt, int room, CancellationToken cancel)
    {
        var tokens = _context!.Tokenize(prompt, addBos: true, special: true).ToList();
        if (tokens.Count + room > _context.ContextSize)
            throw new ChatException(Strings.T("The request is too long for the AI model."));
        var same = 0;
        while (same < _held.Count && same < tokens.Count - 1 && _held[same] == tokens[same]) same++;
        _context.NativeHandle.MemorySequenceRemove(LLamaSeqId.Zero, same, -1);
        _held.RemoveRange(same, _held.Count - same);
        var rest = tokens.GetRange(same, tokens.Count - same);
        _batch!.Clear();
        var (result, _, past) = await _context.DecodeAsync(rest, LLamaSeqId.Zero, _batch, same);
        if (result != DecodeResult.Ok) { Forget(); throw new ChatException(Strings.T("The AI model file couldn't be loaded.")); }
        _held.AddRange(rest);
        return past;
    }

    /// <summary>Empties the context (after an error or a stop halfway), so the next prompt is read whole.</summary>
    private void Forget()
    {
        _held.Clear();
        try { _context?.NativeHandle.MemoryClear(); } catch (Exception ex) { DebugLog.Write($"llama clear: {ex.Message}"); }
    }

    private async Task Load(CancellationToken cancel)
    {
        if (_weights is not null) return;
        if (!_configured)
        {
            // Vulkan first (any GPU, no CUDA install needed), the CPU when there is no usable GPU.
            NativeLibraryConfig.All.WithVulkan(true).WithAutoFallback(true).WithLogCallback((level, message) =>
            {
                if (level is LLamaLogLevel.Warning or LLamaLogLevel.Error) // not the loading dots ("Continue") DebugLog.Write($"llama: {message.TrimEnd()}");
            });
            _configured = true;
        }
        var parameters = new ModelParams(path)
        {
            ContextSize = 8192,       // the guide, the actions and a few rounds of results
            GpuLayerCount = 99,       // all of it on the GPU when it fits (a 4B model at 4 bits does on 8 GB)
        };
        try
        {
            _weights = await LLamaWeights.LoadFromFileAsync(parameters, cancel);
            _context = _weights.CreateContext(parameters);
            _batch = new LLamaBatch();
            _held.Clear();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            DebugLog.Write($"llama load: {ex}");
            _context?.Dispose(); _context = null;
            _weights?.Dispose(); _weights = null;
            throw new ChatException(Strings.T("The AI model file couldn't be loaded."), ex);
        }
    }

    /// <summary>Frees the model's memory (several GB, much of it on the GPU); the next request loads it again.</summary>
    public void Unload()
    {
        if (!_one.Wait(0)) return; // busy
        try { _context?.Dispose(); _context = null; _held.Clear(); _weights?.Dispose(); _weights = null; }
        finally { _one.Release(); }
    }

    public void Dispose() => Unload();

    /// <summary>The answer format and the actions, added to the guide for local models.</summary>
    public static string Protocol(IReadOnlyList<ToolSpec> tools)
    {
        var text = new StringBuilder("""
            ## How to answer
            Always answer with one JSON object and nothing else: {"calls": [...], "say": "..."}.
            - "calls": the actions to do now, in order, each {"name": "<action>", "args": {<arguments>}}. Leave it [] when nothing is to be done.
            - "say": a short reply for the owner, in their language. When you call actions, leave "say" empty: you will get their results, then answer again.
            The results of your actions come back as a message that starts with "Results:".

            ## Actions
            """);
        text.Append('\n');
        foreach (var t in tools) text.Append("- ").Append(t.Name).Append(": ").Append(t.Description).Append(" Arguments: ").Append(t.Parameters.GetRawText()).Append('\n');
        if (tools.Count == 0) text.Append("(none: answer with \"calls\": [])\n");
        return text.ToString();
    }

    private static string Encode(string say, IReadOnlyList<ToolCall> calls) =>
        JsonSerializer.Serialize(new { calls = calls.Select(c => new { name = c.Name, args = c.Args }), say });

    private static string Results(IReadOnlyList<(ToolCall Call, string Result)> results) =>
        "Results:\n" + string.Join("\n", results.Select(r => $"{r.Call.Name}: {r.Result}"));

    /// <summary>The model's JSON as a reply. Should the grammar ever be cut short (out of tokens), what it said is kept.</summary>
    public static Reply Decode(string json, int round)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var say = root.TryGetProperty("say", out var s) && s.ValueKind == JsonValueKind.String ? s.GetString()! : "";
            var calls = new List<ToolCall>();
            if (root.TryGetProperty("calls", out var c) && c.ValueKind == JsonValueKind.Array)
                foreach (var call in c.EnumerateArray())
                    if (call.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String)
                        calls.Add(new ToolCall($"local_{round}_{calls.Count}", n.GetString()!,
                            call.TryGetProperty("args", out var a) && a.ValueKind == JsonValueKind.Object ? a.Clone() : Agent.Empty));
            return new Reply(say.Trim(), calls);
        }
        catch (JsonException)
        {
            DebugLog.Write($"local model wrote unreadable JSON: {json}");
            throw new ChatException(Strings.T("The AI model gave an answer Verti couldn't read. Try again."));
        }
    }

    /// <summary>
    /// The GBNF grammar for the answer: the JSON object above, with "name" limited to the actions offered. Whitespace
    /// is limited too, so the model can't fill its tokens with spaces.
    /// </summary>
    public static string GrammarFor(IReadOnlyList<ToolSpec> tools)
    {
        var names = tools.Count == 0 ? "\"\\\"\\\"\"" : string.Join(" | ", tools.Select(t => $"\"\\\"{t.Name}\\\"\""));
        var calls = tools.Count == 0 ? "\"[\" ws \"]\"" : "\"[\" ws ( call ( ws \",\" ws call )* )? ws \"]\"";
        return $$"""
            root ::= "{" ws "\"calls\"" ws ":" ws calls ws "," ws "\"say\"" ws ":" ws string ws "}"
            calls ::= {{calls}}
            call ::= "{" ws "\"name\"" ws ":" ws name ws "," ws "\"args\"" ws ":" ws object ws "}"
            name ::= {{names}}
            value ::= object | array | string | number | "true" | "false" | "null"
            object ::= "{" ws ( string ws ":" ws value ( ws "," ws string ws ":" ws value )* )? ws "}"
            array ::= "[" ws ( value ( ws "," ws value )* )? ws "]"
            string ::= "\"" ( [^"\\\x7F\x00-\x1F] | "\\" ( ["\\/bfnrt] | "u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] ) )* "\""
            number ::= "-"? ( "0" | [1-9] [0-9]* ) ( "." [0-9]+ )? ( [eE] [-+]? [0-9]+ )?
            ws ::= [ \t\n]? [ \t\n]? [ \t\n]?
            """;
    }
}
