using System.IO;
using System.Text.Json;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// The voice assistant's host side: listens (hotkey, mic button, or the wake word), turns speech into text, asks the
/// chosen AI model, runs the actions it asks for on the page (`runTool`), speaks the answer, and downloads the models
/// it needs on first use. The page owns the actions (each card declares its own, js/tools.js); this class never
/// changes data itself.
/// </summary>
public sealed class AssistantService : IDisposable
{
    private readonly AppSettings _settings;
    private readonly Action<string, object?> _post;
    private readonly Action<Action> _onUi;
    private readonly Microphone _mic = new();
    private readonly SpeechToText _speech = new();
    private readonly Voice _voice = new();
    private readonly ModelDownloader _downloads;
    private readonly Dictionary<string, (long Received, long Total, string? Error)> _progress = [];
    private readonly HashSet<string> _stopped = []; // stopped by the owner: not fetched ahead again until asked for
    private readonly Dictionary<string, TaskCompletionSource<string>> _calls = [];
    private readonly Conversation _chat;
    private readonly System.Windows.Threading.DispatcherTimer _idle = new() { Interval = TimeSpan.FromMinutes(1) };
    private WakeWord? _wake;
    private string _wakeKey = "";
    private bool _wakeLost; // the wake word's microphone went away: it starts again when one is back
    private Utterance? _recording;
    private CancellationTokenSource? _work;
    private DateTime _lastUse = DateTime.Now;
    private string _state = "idle";
    private int _nextCall;
    private int _listen; // counts the requests to listen and the cancels: a download that ends looks whether it is still wanted

    /// <summary>`post` sends a message to the page; `onUi` runs work on the UI thread (microphone events come from NAudio's).</summary>
    public AssistantService(AppSettings settings, Action<string, object?> post, Action<Action> onUi, Conversation? chat = null)
    {
        _settings = settings;
        _chat = chat ?? new Conversation(Conversation.DefaultPath);
        _post = post;
        _onUi = onUi;
        _downloads = new ModelDownloader((f, received, total) => onUi(() =>
        {
            _progress[f.Id] = (received, total, null);
            SendModels();
        }));
        _mic.Samples += samples => onUi(() => OnSamples(samples));
        _mic.Failed += message => onUi(MicrophoneFailed);
        // Models stay loaded for quick answers, and are let go after 10 idle minutes (gigabytes, much of it on the GPU).
        _idle.Tick += (_, _) =>
        {
            RestartWakeWord();
            if (_state != "idle" || DateTime.Now - _lastUse < TimeSpan.FromMinutes(10)) return;
            _speech.Unload();
            _voice.Unload();
        };
        _idle.Start();
    }

    public string State => _state;

    private void SetState(string state, string? error = null)
    {
        _state = state;
        _post("assistant", new { state, error });
    }

    // ---------- Listening ----------

    /// <summary>The hotkey or the mic button: starts listening, or ends the recording early, or cancels a running request and listens again.</summary>
    public void ToggleListening()
    {
        if (!_settings.AssistantOn) return;
        if (_recording is { } r) { r.Stop(); FinishRecording(); return; }
        Cancel();
        StartListening();
    }

    private async void StartListening()
    {
        var request = ++_listen;
        _lastUse = DateTime.Now;
        _voice.Stop();
        // Whisper first: listening before the model is here would waste what's said.
        if (!ModelFiles.Have(ModelFiles.Whisper))
        {
            SetState("downloading");
            try { await Fetch(ModelFiles.Whisper); }
            catch (Exception ex) when (ex is IOException or System.Net.Http.HttpRequestException)
            {
                if (request == _listen) Failed(ModelFiles.Whisper, ex);
                return;
            }
            // Minutes later: cancelled meanwhile, or asked for again (that request opens the microphone itself). Opening
            // it now would leave it on with nobody asking, or open it twice and close it once.
            if (request != _listen) return;
        }
        if (!_mic.Open()) { SetState("idle", Strings.T("No microphone was found.")); return; }
        _recording = new Utterance();
        SetState("listening");
        Prepare(); // Whisper and the AI model load (or download) while the owner speaks
    }

    private void OnSamples(short[] samples)
    {
        if (_wake is { } wake && _recording is null && _state is "idle")
        {
            try
            {
                if (wake.Feed(samples)) { DebugLog.Write("wake word heard"); StartListening(); }
            }
            catch (Exception ex) { ErrorLog.Write(ex); StopWakeWord(); }
            return;
        }
        if (_recording is not { } r) return;
        // The panel's sound level: how loud this 80 ms was, 0..1 (speech at arm's length is about 0.3–0.8).
        _post("assistantLevel", new { level = Math.Round(Math.Min(1, Math.Sqrt(Utterance.Rms(samples) / 6000)), 2) });
        if (r.Add(samples)) FinishRecording();
    }

    private void StopRecording()
    {
        if (_recording is null) return;
        _recording = null;
        _mic.Close();
    }

    /// <summary>
    /// The microphone went away (a USB or Bluetooth one unplugged). Everyone's use of it ends with the device, the
    /// wake word's too, so the next request opens whatever microphone there is then; the wake word starts again
    /// right away if another one is there, and otherwise when one is back (the idle timer looks every minute).
    /// </summary>
    private void MicrophoneFailed()
    {
        _recording = null;
        _wake?.Dispose();
        _wake = null;
        _wakeKey = "";
        _mic.Reset();
        SetState("idle", Strings.T("The microphone stopped."));
        _wakeLost = true;
        RestartWakeWord();
    }

    /// <summary>Tries the wake word again after its microphone was lost, without a message each time there is still none.</summary>
    private void RestartWakeWord()
    {
        if (!_wakeLost || _wake is not null || _wakeKey.Length > 0) return;
        if (!Microphone.Any) return;
        _wakeLost = false;
        UpdateWakeWord();
    }

    private async void FinishRecording()
    {
        var recording = _recording!;
        StopRecording();
        if (!recording.HasSpeech) { SetState("idle"); _post("assistantHeard", new { text = "" }); return; }
        SetState("transcribing");
        _work = new CancellationTokenSource();
        try
        {
            var text = await Task.Run(() => _speech.Transcribe(ModelFiles.PathOf(ModelFiles.Whisper), recording.ToFloats(), _settings.AssistantSpeech, _work.Token));
            SetState("idle");
            _post("assistantHeard", new { text }); // the page sends it back as assistantAsk, with the cards' actions
        }
        catch (OperationCanceledException) { SetState("idle"); }
        catch (Exception ex)
        {
            ErrorLog.Write(ex);
            SetState("idle", Strings.T("Speech recognition failed."));
        }
    }

    // ---------- The wake word ----------

    /// <summary>Starts or stops listening for the wake word as the settings say (off by default).</summary>
    public async void UpdateWakeWord()
    {
        var key = _settings.AssistantOn ? _settings.AssistantWake switch
        {
            "verti" => ModelFiles.HeyVerti,
            "jarvis" => ModelFiles.PathOf(ModelFiles.Jarvis),
            "custom" when File.Exists(_settings.AssistantWakeModel) => _settings.AssistantWakeModel,
            _ => "",
        } : "";
        if (key == _wakeKey) return;
        StopWakeWord();
        if (key.Length == 0) return;
        _wakeKey = key;
        try
        {
            var melspec = await _downloads.Get(ModelFiles.Melspec);
            var embedding = await _downloads.Get(ModelFiles.Embedding);
            if (_settings.AssistantWake == "jarvis") await _downloads.Get(ModelFiles.Jarvis);
            if (_wakeKey != key) return; // changed while downloading
            _wake = new WakeWord(melspec, embedding, key);
            if (!_mic.Open())
            {
                _wake.Dispose();
                _wake = null;
                _wakeKey = "";
                SetState("idle", Strings.T("No microphone was found."));
            }
        }
        catch (Exception ex) when (ex is IOException or System.Net.Http.HttpRequestException or Microsoft.ML.OnnxRuntime.OnnxRuntimeException)
        {
            if (ex is not DownloadStoppedException) ErrorLog.Write(ex);
            _wakeKey = "";
            SetState("idle", Strings.T(ex is DownloadStoppedException ? "Download stopped." : "The wake word couldn't start."));
        }
    }

    private void StopWakeWord()
    {
        if (_wake is null) { _wakeKey = ""; return; }
        _wake.Dispose();
        _wake = null;
        _wakeKey = "";
        _mic.Close();
    }

    // ---------- Asking the model ----------

    /// <summary>A request (heard or typed) with the cards' actions and what the page says about itself.</summary>
    public async void Ask(string text, IReadOnlyList<ToolSpec> tools, string context)
    {
        Cancel();
        _lastUse = DateTime.Now;
        SetState("thinking");
        var work = _work = new CancellationTokenSource();
        try
        {
            var model = GetModelReady();
            if (model is null) return; // the reason is shown already
            // What was said before goes with it, so a request can follow the last one. Read here, on the UI thread,
            // where the conversation also changes.
            var (asked, before) = (DateTime.Now, _chat.Turns.ToArray());
            var (answer, exchange) = await Task.Run(() => Agent.Converse(model, SystemPrompt(context), before, text, tools, RunTool, work.Token), work.Token);
            if (work.IsCancellationRequested) return;
            _chat.Add(exchange, asked); // only a request that got its answer: a cancelled or failed one is not remembered
            SendChat();
            if (answer.Length == 0) answer = Strings.T("Done.");
            SetState("idle");
            _post("assistantReply", new { text = answer });
            if (_settings.AssistantVoice) await Speak(answer);
        }
        catch (OperationCanceledException) { }
        catch (ChatException ex)
        {
            DebugLog.Write($"assistant: {ex.Message} {ex.InnerException?.Message}");
            SetState("idle", ex.Message);
        }
        catch (Exception ex)
        {
            ErrorLog.Write(ex);
            SetState("idle", Strings.T("Something went wrong with the assistant."));
        }
        finally { _lastUse = DateTime.Now; }
    }

    /// <summary>A new chat (the panel's button): what runs stops, and the next request starts with nothing before it.</summary>
    public void NewChat()
    {
        Cancel();
        _chat.Clear();
        SendChat();
    }

    /// <summary>Tells the page how many requests the conversation holds (0 = a new chat).</summary>
    public void SendChat() => _post("assistantChat", new { requests = _chat.Count });

    /// <summary>Stops whatever runs: a recording, a request, the voice.</summary>
    public void Cancel()
    {
        _listen++;
        _work?.Cancel();
        _work = null;
        StopRecording();
        _voice.Stop();
        lock (_calls)
        {
            foreach (var call in _calls.Values) call.TrySetCanceled();
            _calls.Clear();
        }
        if (_state != "idle") SetState("idle");
    }

    /// <summary>Asks the page to run one of the cards' actions; its answer comes back as `assistantResult`.</summary>
    private Task<string> RunTool(ToolCall call)
    {
        var id = $"c{Interlocked.Increment(ref _nextCall)}";
        var done = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_calls) _calls[id] = done;
        _onUi(() => _post("assistantCall", new { id, name = call.Name, args = call.Args }));
        // A page that never answers (reloading, say) must not hang the request.
        _ = Task.Delay(TimeSpan.FromSeconds(20)).ContinueWith(_ => done.TrySetResult(JsonSerializer.Serialize(new { error = "The action took too long." })), TaskScheduler.Default);
        return done.Task.ContinueWith(t => { lock (_calls) _calls.Remove(id); return t.IsCanceled ? throw new OperationCanceledException() : t.Result; }, TaskScheduler.Default);
    }

    public void ToolResult(string id, string result)
    {
        lock (_calls) if (_calls.TryGetValue(id, out var call)) call.TrySetResult(result);
    }

    /// <summary>GUIDE.md, then the moment and what the page says about itself (pages, cards).</summary>
    private static string SystemPrompt(string context)
    {
        string guide;
        try { guide = Features.Guide(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "assistant", "GUIDE.md")), Features.CustomCards); }
        catch (IOException) { guide = "You are Verti's assistant. Use the actions to do what the owner asks."; }
        var now = DateTime.Now;
        return $"{guide}\n\n## Now\nIt is {now:dddd, yyyy-MM-dd HH:mm} (local time; weeks start on Monday). The owner's language: {(Strings.Language == "tr" ? "Turkish" : "English")}.\n{context}";
    }

    /// <summary>The model the settings choose, ready to answer; null (with the reason shown) when it can't be.</summary>
    private IChatModel? GetModelReady()
    {
        var model = ConnectedModel(out var missing);
        if (model is null) SetState("idle", missing);
        return model;
    }

    /// <summary>
    /// The model the owner connected in Settings → Assistant: an OpenAI-compatible API (a service, an own server or
    /// agent) or the Claude API. Verti runs no model itself. Null, with what is `missing`, when none is connected
    /// (also a settings.json from when Verti had a built-in model: "builtin" or "file").
    /// </summary>
    private IChatModel? ConnectedModel(out string missing)
    {
        missing = "";
        switch (_settings.AssistantBackend)
        {
            case "server":
                if (_settings.AssistantServerUrl.Length == 0) { missing = Strings.T("Set the AI server's address in Settings → Assistant."); return null; }
                return new OpenAiModel(_settings.AssistantServerUrl, _settings.AssistantServerModel, ApiKeys.Get("openai"));
            case "claude":
                if (ApiKeys.Get("claude") is not { } key) { missing = Strings.T("Add a Claude API key in Settings → Assistant."); return null; }
                return new ClaudeModel(_settings.AssistantClaudeModel, key);
            default:
                missing = Strings.T("Connect an AI model in Settings → Assistant.");
                return null;
        }
    }

    private CancellationTokenSource? _test;

    /// <summary>
    /// Settings → Assistant, "Test connection": one small request to the connected model, with an action offered, as
    /// every real request has (a model that can't use actions is no use here). Answers with `assistantTest`.
    /// </summary>
    public async void Test()
    {
        _test?.Cancel();
        var test = _test = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        string? error = null;
        try
        {
            if (ConnectedModel(out var missing) is not { } model) error = missing;
            else await Task.Run(() => model.Next("This is a connection test. Reply with OK.", [Turn.User("Hello")], [TestTool], test.Token), test.Token);
        }
        catch (OperationCanceledException)
        {
            if (_test != test) return; // a newer test took over
            error = Strings.T("No answer after 30 seconds.");
        }
        catch (ChatException ex)
        {
            DebugLog.Write($"assistant test: {ex.Message} {ex.InnerException?.Message}");
            error = ex.Message;
        }
        catch (Exception ex)
        {
            ErrorLog.Write(ex);
            error = Strings.T("Something went wrong with the assistant.");
        }
        if (_test != test) return;
        _test = null;
        _post("assistantTest", new { ok = error is null, error });
    }

    private static readonly ToolSpec TestTool = new("verti_ping", "Does nothing. There is no need to call it.",
        JsonSerializer.SerializeToElement(new { type = "object", properties = new { } }));

    /// <summary>
    /// Gets Whisper and the voices ready without a word on screen (what goes wrong shows when the request is made):
    /// when listening starts, and when the owner starts typing a request.
    /// </summary>
    public void Prepare()
    {
        if (!_settings.AssistantOn) return;
        _lastUse = DateTime.Now;
        try
        {
            if (ModelFiles.Have(ModelFiles.Whisper)) _ = Task.Run(() => _speech.Warm(ModelFiles.PathOf(ModelFiles.Whisper)));
            foreach (var voice in Voices().Where(v => !ModelFiles.Have(v) && !_stopped.Contains(v.Id))) _ = _downloads.Get(voice).ContinueWith(t => DebugLog.Write($"voice download: {t.Exception?.GetBaseException().Message}"), TaskContinuationOptions.OnlyOnFaulted);
        }
        catch (Exception ex) { DebugLog.Write($"preload: {ex.Message}"); }
    }

    // ---------- Model files ----------

    /// <summary>Downloads now what the settings will need (Settings → Assistant, "Download now").</summary>
    public async void DownloadNeeded()
    {
        _stopped.Clear();
        try
        {
            foreach (var f in Needed())
            {
                // One file's failure doesn't end the others. A damaged archive fails while unpacking: caught like
                // network and disk errors, as Speak does.
                try { await _downloads.Get(f); }
                catch (DownloadStoppedException) { }
                catch (Exception ex) when (ex is IOException or System.Net.Http.HttpRequestException or InvalidDataException or ICSharpCode.SharpZipLib.SharpZipBaseException)
                {
                    DebugLog.Write($"download {f.Id}: {ex.Message}");
                }
            }
        }
        finally { SendModels(); } // whatever happened, Settings shows where each file stands
    }

    /// <summary>
    /// Stops a file's download (Settings → Assistant, Stop). What came stays in its `.part`, and "Download now" or
    /// the next request that needs the file carries on from there; until then it isn't fetched ahead of time.
    /// </summary>
    public async void StopDownload(string id)
    {
        if (_downloads.Stop(id) is { } download)
        {
            _stopped.Add(id);
            try { await download; }
            catch (Exception ex) when (ex is IOException or System.Net.Http.HttpRequestException) { } // whoever started it hears how it ended
        }
        SendModels();
    }

    /// <summary>A file a request needs now: downloaded even if the owner stopped it before.</summary>
    private Task<string> Fetch(ModelFile f)
    {
        _stopped.Remove(f.Id);
        return _downloads.Get(f);
    }

    private void Failed(ModelFile f, Exception ex)
    {
        if (ex is DownloadStoppedException)
        {
            SendModels();
            SetState("idle", Strings.T("Download stopped."));
            return;
        }
        DebugLog.Write($"download {f.FileName}: {ex.Message}");
        _progress[f.Id] = (0, f.Size, ex.Message);
        SendModels();
        SetState("idle", ex is DownloadMismatchException
            ? Strings.T("{0}: the download wasn't the expected file, so it was deleted. Try again later.", Strings.T(f.Name))
            : Strings.T("{0} couldn't be downloaded. Check the internet connection and try again.", Strings.T(f.Name)));
    }

    /// <summary>The files the current settings use.</summary>
    public IEnumerable<ModelFile> Needed()
    {
        yield return ModelFiles.Whisper;
        if (_settings.AssistantWake is "verti" or "jarvis" or "custom") { yield return ModelFiles.Melspec; yield return ModelFiles.Embedding; }
        if (_settings.AssistantWake == "jarvis") yield return ModelFiles.Jarvis;
        foreach (var voice in Voices()) yield return voice;
    }

    /// <summary>The Piper voices the settings need: the languages the owner speaks (both while Whisper guesses).</summary>
    private IEnumerable<ModelFile> Voices()
    {
        if (!_settings.AssistantVoice || _settings.AssistantVoiceEngine != "piper") yield break;
        if (_settings.AssistantSpeech != "en") yield return ModelFiles.VoiceFor("tr", _settings.AssistantVoiceTr);
        if (_settings.AssistantSpeech != "tr") yield return ModelFiles.VoiceFor("en", _settings.AssistantVoiceEn);
    }

    /// <summary>Reads the reply aloud in its own language, with that language's Piper voice (downloaded first if need be) or a Windows voice.</summary>
    private async Task Speak(string answer)
    {
        var language = Voice.LanguageOf(answer, _settings.AssistantSpeech is "en" or "tr" ? _settings.AssistantSpeech : Strings.Language);
        string? folder = null;
        if (_settings.AssistantVoiceEngine == "piper")
        {
            var file = ModelFiles.VoiceFor(language, language == "tr" ? _settings.AssistantVoiceTr : _settings.AssistantVoiceEn);
            try { folder = await _downloads.Get(file); }
            catch (Exception ex) when (ex is IOException or System.Net.Http.HttpRequestException or InvalidDataException or ICSharpCode.SharpZipLib.SharpZipBaseException)
            {
                DebugLog.Write($"voice download: {ex.Message}"); // the Windows voice reads it this time
            }
        }
        await _voice.Say(answer, language, folder);
    }

    public void SendModels()
    {
        var running = _downloads.Running;
        _post("assistantModels", new
        {
            folder = ModelFiles.Dir,
            items = Needed().Select(f => new
            {
                id = f.Id,
                name = Strings.T(f.Name),
                size = f.Size,
                have = ModelFiles.Have(f),
                downloading = running.Contains(f.Id),
                stopped = !running.Contains(f.Id) && _stopped.Contains(f.Id) && !ModelFiles.Have(f),
                received = _progress.TryGetValue(f.Id, out var p) ? p.Received : 0,
                total = p.Total > 0 ? p.Total : f.Size,
                error = p.Error,
            }),
        });
    }

    public void Dispose()
    {
        Cancel();
        StopWakeWord();
        _idle.Stop();
        _mic.Dispose();
        _speech.Dispose();
        _voice.Dispose();
    }
}
