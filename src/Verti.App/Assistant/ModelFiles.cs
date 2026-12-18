using System.IO;
using System.Net.Http;

namespace Verti.Assistant;

/// <summary>
/// A file the assistant downloads on first use: where it comes from and roughly how big it is. A `.tar.bz2` is
/// unpacked into a folder of the same name (without the extension), which is then its path.
/// </summary>
public sealed record ModelFile(string Id, string Name, string FileName, string Url, long Size)
{
    public bool IsArchive => FileName.EndsWith(".tar.bz2", StringComparison.Ordinal);
    public string Folder => FileName[..^".tar.bz2".Length];
}

/// <summary>
/// The assistant's model files, in %LocalAppData%\Verti\models (local app data: they are big and belong to this PC,
/// not to a roaming profile). Each is downloaded the first time it is needed, or from Settings → Assistant, into
/// `&lt;file&gt;.part`, which a later try carries on from (also after the owner stops it); it gets its real name only once complete.
/// </summary>
public static class ModelFiles
{
    // Speech to text: Whisper large-v3-turbo, 8-bit (874 MB). small (used until 2026-12-18) misheard Turkish too often;
    // turbo has large-v3's encoder with a smaller, faster decoder, and 8-bit is as good as the full model. On the
    // owner's GPUs (RTX 4070 Laptop, 8 GB; RTX 4070 Ti, 12 GB) it takes about 1.5 GB and a request well under a second.
    public static readonly ModelFile Whisper = new("whisper", "Speech recognition (Whisper large-v3-turbo)", "ggml-large-v3-turbo-q8_0.bin",
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin", 874_188_075);

    // The built-in AI model: Qwen3 4B Instruct (2507), 4-bit (Q4_K_M, 2.5 GB). It fits a GTX 1080's 8 GB with room for
    // Whisper, follows instructions well for its size and reads Turkish. Apache 2.0.
    public static readonly ModelFile Llm = new("llm", "AI model (Qwen3 4B Instruct)", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        "https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", 2_500_000_000);

    // openWakeWord (Apache 2.0): the shared feature models, and the ready-made "Hey Jarvis" word.
    private const string Oww = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/";
    public static readonly ModelFile Melspec = new("melspec", "Wake word: sound features", "melspectrogram.onnx", Oww + "melspectrogram.onnx", 1_087_958);
    public static readonly ModelFile Embedding = new("embedding", "Wake word: speech features", "embedding_model.onnx", Oww + "embedding_model.onnx", 1_326_578);
    public static readonly ModelFile Jarvis = new("jarvis", "Wake word: Hey Jarvis", "hey_jarvis_v0.1.onnx", Oww + "hey_jarvis_v0.1.onnx", 1_271_370);

    // The spoken replies: Piper voices (VITS, about 65 MB each with espeak-ng's pronunciation data), as sherpa-onnx
    // packs them. Natural and quick on the CPU (a sentence in about a tenth of its length). One per language; the
    // Turkish ones are CC0 and were fine-tuned from the English lessac voice.
    private const string Piper = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/";
    private static ModelFile Voice(string language, string name, string file, long size) =>
        new($"voice-{language}-{name.ToLowerInvariant()}", $"Voice: {name}", $"vits-piper-{file}.tar.bz2", $"{Piper}vits-piper-{file}.tar.bz2", size);
    public static readonly ModelFile[] VoicesTr =
    [
        Voice("tr", "Fahrettin", "tr_TR-fahrettin-medium", 67_212_827),
        Voice("tr", "Fettah", "tr_TR-fettah-medium", 67_174_342),
        Voice("tr", "Dfki", "tr_TR-dfki-medium", 67_201_221),
    ];
    public static readonly ModelFile[] VoicesEn =
    [
        Voice("en", "Ryan", "en_US-ryan-medium", 67_213_100),
        Voice("en", "Amy", "en_US-amy-medium", 67_223_746),
        Voice("en", "Lessac", "en_US-lessac-medium", 67_230_653),
        Voice("en", "Alba", "en_GB-alba-medium", 67_212_349),
    ];
    /// <summary>The voice for a language (`tr` or `en`) by its settings name, else the first.</summary>
    public static ModelFile VoiceFor(string language, string name)
    {
        var list = language == "tr" ? VoicesTr : VoicesEn;
        return list.FirstOrDefault(v => v.Id == $"voice-{language}-{name}") ?? list[0];
    }

    public static readonly ModelFile[] All = [Whisper, Llm, Melspec, Embedding, Jarvis, .. VoicesTr, .. VoicesEn];

    public static string Dir
    {
        get
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Verti", "models");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }

    public static string PathOf(ModelFile f) => Path.Combine(Dir, f.IsArchive ? f.Folder : f.FileName);
    public static bool Have(ModelFile f) => f.IsArchive ? File.Exists(Path.Combine(PathOf(f), "tokens.txt")) : File.Exists(PathOf(f));
}

/// <summary>The owner stopped this download (Settings → Assistant). Its `.part` stays, so the next try carries on.</summary>
public sealed class DownloadStoppedException(ModelFile file) : IOException($"{file.FileName}: download stopped")
{
    public ModelFile Model { get; } = file;
}

/// <summary>
/// Downloads model files one at a time, reporting progress. Asking for a file already on its way waits for that
/// download instead of starting a second one. <see cref="Stop"/> ends one (waiting or running) with a
/// <see cref="DownloadStoppedException"/>.
/// </summary>
public sealed class ModelDownloader(Action<ModelFile, long, long> onProgress)
{
    private static readonly HttpClient Http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly Dictionary<string, Task<string>> _running = [];
    private readonly Dictionary<string, CancellationTokenSource> _stops = [];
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
            var stop = new CancellationTokenSource();
            var task = Run();
            if (!task.IsCompleted) { _running[f.Id] = task; _stops[f.Id] = stop; }
            return task;

            // Off the list before the task ends, so whoever awaits it sees it gone from Running.
            async Task<string> Run()
            {
                try { return await Download(f, stop.Token); }
                finally
                {
                    lock (_running) { _running.Remove(f.Id); _stops.Remove(f.Id); }
                    stop.Dispose();
                }
            }
        }
    }

    /// <summary>
    /// Stops a file's download, if it is downloading or waiting its turn: returns its task, which ends (with a
    /// <see cref="DownloadStoppedException"/>) once the file is closed. Null when it isn't downloading.
    /// </summary>
    public Task<string>? Stop(string id)
    {
        lock (_running)
        {
            if (!_stops.TryGetValue(id, out var stop)) return null;
            stop.Cancel();
            return _running[id];
        }
    }

    private async Task<string> Download(ModelFile f, CancellationToken token)
    {
        try { return await DownloadOne(f, token); }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw new DownloadStoppedException(f); }
    }

    private async Task<string> DownloadOne(ModelFile f, CancellationToken token)
    {
        await _one.WaitAsync(token);
        try
        {
            var path = ModelFiles.PathOf(f);
            if (ModelFiles.Have(f)) return path;
            var file = Path.Combine(ModelFiles.Dir, f.FileName);
            var part = file + ".part";
            var have = File.Exists(part) ? new FileInfo(part).Length : 0;
            using var request = new HttpRequestMessage(HttpMethod.Get, f.Url);
            if (have > 0) request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(have, null);
            using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
            if (response.StatusCode == System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
            {
                File.Delete(part); // not a part of this file (it changed on the server): start again next time
                throw new IOException($"{f.FileName}: the partial download didn't match; it starts over on the next try");
            }
            response.EnsureSuccessStatusCode();
            var resumed = response.StatusCode == System.Net.HttpStatusCode.PartialContent;
            if (!resumed) have = 0;
            var total = have + (response.Content.Headers.ContentLength ?? f.Size - have);
            await using (var body = await response.Content.ReadAsStreamAsync(token))
            await using (var output = new FileStream(part, resumed ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, useAsync: true))
            {
                var buffer = new byte[1 << 16];
                var lastReport = DateTime.MinValue;
                onProgress(f, have, total);
                for (int n; (n = await body.ReadAsync(buffer, token)) > 0;)
                {
                    await output.WriteAsync(buffer.AsMemory(0, n), CancellationToken.None); // a stop lands between blocks: the .part stays whole
                    have += n;
                    if (DateTime.UtcNow - lastReport > TimeSpan.FromMilliseconds(250)) { lastReport = DateTime.UtcNow; onProgress(f, have, total); }
                }
            }
            if (have < total) throw new IOException($"{f.FileName}: the download ended early ({have} of {total} bytes); it carries on next time");
            File.Move(part, file, overwrite: true);
            if (f.IsArchive) await Task.Run(() => Unpack(file, path));
            onProgress(f, total, total);
            return path;
        }
        finally { _one.Release(); }
    }

    /// <summary>
    /// Unpacks a downloaded .tar.bz2 (one top folder, named like the archive) into `folder`, through a temporary
    /// folder so a half-unpacked one never counts as there; then deletes the archive.
    /// </summary>
    private static void Unpack(string archive, string folder)
    {
        var temp = folder + ".unpacking";
        if (Directory.Exists(temp)) Directory.Delete(temp, recursive: true);
        Directory.CreateDirectory(temp);
        using (var stream = File.OpenRead(archive))
        using (var bz2 = new ICSharpCode.SharpZipLib.BZip2.BZip2InputStream(stream))
            System.Formats.Tar.TarFile.ExtractToDirectory(bz2, temp, overwriteFiles: true);
        var inner = Path.Combine(temp, Path.GetFileName(folder));
        if (Directory.Exists(folder)) Directory.Delete(folder, recursive: true);
        Directory.Move(Directory.Exists(inner) ? inner : temp, folder);
        if (Directory.Exists(temp)) Directory.Delete(temp, recursive: true);
        File.Delete(archive);
    }
}
