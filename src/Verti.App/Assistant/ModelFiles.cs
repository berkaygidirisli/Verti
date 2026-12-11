using System.IO;
using System.Net.Http;

namespace Verti.Assistant;

/// <summary>A file the assistant downloads on first use: where it comes from and roughly how big it is.</summary>
public sealed record ModelFile(string Id, string Name, string FileName, string Url, long Size);

/// <summary>
/// The assistant's model files, in %LocalAppData%\Verti\models (local app data: they are big and belong to this PC,
/// not to a roaming profile). Each is downloaded the first time it is needed, or from Settings → Assistant, into
/// `&lt;file&gt;.part`, which a later try carries on from; it gets its real name only once complete.
/// </summary>
public static class ModelFiles
{
    // Speech to text: Whisper small, 5-bit quantized (about 190 MB). base is too weak for Turkish; small is the
    // smallest that understands it well, and quantized it runs quickly on a GTX 1080 or a modern CPU.
    public static readonly ModelFile Whisper = new("whisper", "Speech recognition (Whisper small)", "ggml-small-q5_1.bin",
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin", 190_000_000);

    // The built-in AI model: Qwen3 4B Instruct (2507), 4-bit (Q4_K_M, 2.5 GB). It fits a GTX 1080's 8 GB with room for
    // Whisper, follows instructions well for its size and reads Turkish. Apache 2.0.
    public static readonly ModelFile Llm = new("llm", "AI model (Qwen3 4B Instruct)", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        "https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", 2_500_000_000);

    // openWakeWord (Apache 2.0): the shared feature models, and the ready-made "Hey Jarvis" word.
    private const string Oww = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/";
    public static readonly ModelFile Melspec = new("melspec", "Wake word: sound features", "melspectrogram.onnx", Oww + "melspectrogram.onnx", 1_087_958);
    public static readonly ModelFile Embedding = new("embedding", "Wake word: speech features", "embedding_model.onnx", Oww + "embedding_model.onnx", 1_326_578);
    public static readonly ModelFile Jarvis = new("jarvis", "Wake word: Hey Jarvis", "hey_jarvis_v0.1.onnx", Oww + "hey_jarvis_v0.1.onnx", 1_271_370);

    public static readonly ModelFile[] All = [Whisper, Llm, Melspec, Embedding, Jarvis];

    public static string Dir
    {
        get
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Verti", "models");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }

    public static string PathOf(ModelFile f) => Path.Combine(Dir, f.FileName);
    public static bool Have(ModelFile f) => File.Exists(PathOf(f));
}

/// <summary>
/// Downloads model files one at a time, reporting progress. Asking for a file already on its way waits for that
/// download instead of starting a second one.
/// </summary>
public sealed class ModelDownloader(Action<ModelFile, long, long> onProgress)
{
    private static readonly HttpClient Http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly Dictionary<string, Task<string>> _running = [];
    private readonly SemaphoreSlim _one = new(1, 1);

    static ModelDownloader() => Http.DefaultRequestHeaders.UserAgent.ParseAdd("Verti");

    /// <summary>Which files are downloading now.</summary>
    public IReadOnlyCollection<string> Running { get { lock (_running) return _running.Keys.ToList(); } }

    /// <summary>The file's path once it is here; throws (HttpRequestException, IOException) when the download fails.</summary>
    public Task<string> Get(ModelFile f)
    {
        if (ModelFiles.Have(f)) return Task.FromResult(ModelFiles.PathOf(f));
        lock (_running)
        {
            if (_running.TryGetValue(f.Id, out var running)) return running;
            var task = Download(f);
            _running[f.Id] = task;
            task.ContinueWith(_ => { lock (_running) _running.Remove(f.Id); }, TaskScheduler.Default);
            return task;
        }
    }

    private async Task<string> Download(ModelFile f)
    {
        await _one.WaitAsync();
        try
        {
            var path = ModelFiles.PathOf(f);
            if (File.Exists(path)) return path;
            var part = path + ".part";
            var have = File.Exists(part) ? new FileInfo(part).Length : 0;
            using var request = new HttpRequestMessage(HttpMethod.Get, f.Url);
            if (have > 0) request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(have, null);
            using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
            if (response.StatusCode == System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
            {
                File.Delete(part); // not a part of this file (it changed on the server): start again next time
                throw new IOException($"{f.FileName}: the partial download didn't match; it starts over on the next try");
            }
            response.EnsureSuccessStatusCode();
            var resumed = response.StatusCode == System.Net.HttpStatusCode.PartialContent;
            if (!resumed) have = 0;
            var total = have + (response.Content.Headers.ContentLength ?? f.Size - have);
            await using (var body = await response.Content.ReadAsStreamAsync())
            await using (var file = new FileStream(part, resumed ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, useAsync: true))
            {
                var buffer = new byte[1 << 16];
                var lastReport = DateTime.MinValue;
                onProgress(f, have, total);
                for (int n; (n = await body.ReadAsync(buffer)) > 0;)
                {
                    await file.WriteAsync(buffer.AsMemory(0, n));
                    have += n;
                    if (DateTime.UtcNow - lastReport > TimeSpan.FromMilliseconds(250)) { lastReport = DateTime.UtcNow; onProgress(f, have, total); }
                }
            }
            if (have < total) throw new IOException($"{f.FileName}: the download ended early ({have} of {total} bytes); it carries on next time");
            File.Move(part, path, overwrite: true);
            onProgress(f, total, total);
            return path;
        }
        finally { _one.Release(); }
    }
}
