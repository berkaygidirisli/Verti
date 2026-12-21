using System.IO;
using System.Net.Http;
using System.Security.Cryptography;

namespace Verti.Assistant;

/// <summary>
/// A file the assistant downloads on first use: where it comes from, how big it is and the SHA-256 (hex) the
/// download must have. A `.tar.bz2` is unpacked into a folder of the same name (without the extension), which is
/// then its path.
/// </summary>
public sealed record ModelFile(string Id, string Name, string FileName, string Url, long Size, string Sha256)
{
    public bool IsArchive => FileName.EndsWith(".tar.bz2", StringComparison.Ordinal);
    public string Folder => FileName[..^".tar.bz2".Length];
}

/// <summary>
/// The assistant's model files, in %LocalAppData%\Verti\models (local app data: they are big and belong to this PC,
/// not to a roaming profile). Each is downloaded the first time it is needed, or from Settings → Assistant, into
/// `&lt;file&gt;.part`, which a later try carries on from (also after the owner stops it); it gets its real name only once complete
/// and its SHA-256 is the one written here. These files are loaded by native code (whisper.cpp, llama.cpp, ONNX
/// Runtime), so a swapped or damaged one must never be opened: every link names one fixed version (a Hugging Face
/// commit, a GitHub release), and the hash catches the rest (the `tts-models` release is added to over time).
/// To change a model: new link, new size, new hash, together.
/// </summary>
public static class ModelFiles
{
    // Speech to text: Whisper large-v3-turbo, 8-bit (874 MB). small (used until 2026-12-18) misheard Turkish too often;
    // turbo has large-v3's encoder with a smaller, faster decoder, and 8-bit is as good as the full model. On the
    // owner's GPUs (RTX 4070 Laptop, 8 GB; RTX 4070 Ti, 12 GB) it takes about 1.5 GB and a request well under a second.
    public static readonly ModelFile Whisper = new("whisper", "Speech recognition (Whisper large-v3-turbo)", "ggml-large-v3-turbo-q8_0.bin",
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q8_0.bin", 874_188_075,
        "317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1");

    // The built-in AI model: Qwen3 4B Instruct (2507), 4-bit (Q4_K_M, 2.5 GB). It fits a GTX 1080's 8 GB with room for
    // Whisper, follows instructions well for its size and reads Turkish. Apache 2.0.
    public static readonly ModelFile Llm = new("llm", "AI model (Qwen3 4B Instruct)", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        "https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/4edb920b6f14e3b9284d4502a6485103d72cde05/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", 2_497_280_448,
        "8cdb57cbb880d313736a9bc4e3d3d2485f145b5e19cf33783746e753e82641fc");

    // openWakeWord (Apache 2.0): the shared feature models, and the ready-made "Hey Jarvis" word.
    private const string Oww = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/";
    public static readonly ModelFile Melspec = new("melspec", "Wake word: sound features", "melspectrogram.onnx", Oww + "melspectrogram.onnx", 1_087_958,
        "ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f");
    public static readonly ModelFile Embedding = new("embedding", "Wake word: speech features", "embedding_model.onnx", Oww + "embedding_model.onnx", 1_326_578,
        "70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f");
    public static readonly ModelFile Jarvis = new("jarvis", "Wake word: Hey Jarvis", "hey_jarvis_v0.1.onnx", Oww + "hey_jarvis_v0.1.onnx", 1_271_370,
        "94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb");

    // The spoken replies: Piper voices (VITS, about 65 MB each with espeak-ng's pronunciation data), as sherpa-onnx
    // packs them. Natural and quick on the CPU (a sentence in about a tenth of its length). One per language; the
    // Turkish ones are CC0 and were fine-tuned from the English lessac voice.
    private const string Piper = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/";
    private static ModelFile Voice(string language, string name, string file, long size, string sha256) =>
        new($"voice-{language}-{name.ToLowerInvariant()}", $"Voice: {name}", $"vits-piper-{file}.tar.bz2", $"{Piper}vits-piper-{file}.tar.bz2", size, sha256);
    public static readonly ModelFile[] VoicesTr =
    [
        Voice("tr", "Fahrettin", "tr_TR-fahrettin-medium", 67_212_827, "2ee3c18b5dc0a5faf913f995b027163befa6e7a6ad2f5c6b8a2e99fe1aad8b6d"),
        Voice("tr", "Fettah", "tr_TR-fettah-medium", 67_174_342, "314a9910616fb17be882c77f0bcf76796a1914d4d606f3c984f9094cb9abf1e5"),
        Voice("tr", "Dfki", "tr_TR-dfki-medium", 67_201_221, "b63babaefcdd63202c7079aba25b72a2013825ad5895e2aeff03d1ae5a5b3bbf"),
    ];
    public static readonly ModelFile[] VoicesEn =
    [
        Voice("en", "Ryan", "en_US-ryan-medium", 67_213_100, "c546af78b6395b4e7c4ce1ed899438b64426a362f5d4ec5fecd090ded9ad7505"),
        Voice("en", "Amy", "en_US-amy-medium", 67_223_746, "9a5d1fc497f85e8022b785bff5f8105203b1e33099ee6265203efc70b0cb0264"),
        Voice("en", "Lessac", "en_US-lessac-medium", 67_230_653, "9e3febfacf0abf4270172d2958bcec246032b7e88efc2720840cc80c93de334e"),
        Voice("en", "Alba", "en_GB-alba-medium", 67_212_349, "fcd45962906933eec4431d3688f7d74aaac8713c87c6717f91fd3b23463aa1a1"),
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

    /// <summary>
    /// Whether the file at `path` is exactly this model's download: its size and SHA-256. Reads the whole file
    /// (a few seconds for the biggest), so it is asked once, when a download completes.
    /// </summary>
    public static async Task<bool> Matches(ModelFile f, string path, CancellationToken token = default)
    {
        if (new FileInfo(path).Length != f.Size) return false;
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20, useAsync: true);
        return Convert.ToHexString(await SHA256.HashDataAsync(stream, token)).Equals(f.Sha256, StringComparison.OrdinalIgnoreCase);
    }
}

/// <summary>A finished download wasn't the file Verti expects (size or SHA-256). It was deleted, never opened.</summary>
public sealed class DownloadMismatchException(ModelFile file) : IOException($"{file.FileName}: the downloaded file isn't the expected one (wrong SHA-256), so it was deleted")
{
    public ModelFile Model { get; } = file;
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
            if (total != f.Size) // another file than the one written here: don't spend the download on it
            {
                File.Delete(part);
                throw new DownloadMismatchException(f);
            }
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
            if (!await ModelFiles.Matches(f, part, token))
            {
                File.Delete(part); // nothing of it is worth resuming
                throw new DownloadMismatchException(f);
            }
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
