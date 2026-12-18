using System.Text;
using Whisper.net;

namespace Verti.Assistant;

/// <summary>
/// Whisper on this PC (Whisper.net, whisper.cpp): a recording becomes text, offline. The model stays loaded after the
/// first request (about 300 MB) until the assistant is idle for a while.
/// </summary>
public sealed class SpeechToText : IDisposable
{
    private WhisperFactory? _factory;
    private string? _path;
    private readonly SemaphoreSlim _one = new(1, 1);
    private static readonly string[] Spoken = ["tr", "en"]; // the languages Verti speaks

    /// <summary>
    /// The text of a recording. `language` is "en", "tr" or "auto": Whisper tells which of the two was spoken (left to
    /// choose among all its languages, it took short Turkish for Azerbaijani and others). Empty when nothing was said.
    /// </summary>
    public async Task<string> Transcribe(string modelPath, float[] samples, string language, CancellationToken cancel)
    {
        await _one.WaitAsync(cancel);
        try
        {
            Load(modelPath);
            await using var processor = _factory!.CreateBuilder()
                .WithLanguage(language is "en" ? "en" : "tr")
                .WithPrompt("Verti") // the name it will hear most
                .WithNoContext()
                .Build();
            if (language is not ("en" or "tr"))
                processor.ChangeLanguage(processor.DetectLanguageWithProbability(samples, Spoken).language ?? "tr");
            var text = new StringBuilder();
            await foreach (var segment in processor.ProcessAsync(samples, cancel))
                text.Append(segment.Text);
            return Clean(text.ToString());
        }
        finally { _one.Release(); }
    }

    /// <summary>
    /// Whisper's text without what it makes up from silence or noise: bracketed sound notes ("[Music]", "(laughs)")
    /// and its few stock phrases.
    /// </summary>
    public static string Clean(string text)
    {
        text = System.Text.RegularExpressions.Regex.Replace(text, @"\[[^\]]*\]|\([^)]*\)|\*[^*]*\*", " ");
        text = System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ").Trim();
        string[] noise = ["Thank you.", "Thanks for watching!", "Thank you for watching.", "you", "Altyazı M.K.", "İzlediğiniz için teşekkürler."];
        return noise.Any(n => string.Equals(n, text, StringComparison.OrdinalIgnoreCase)) ? "" : text;
    }

    /// <summary>Loads the model ahead of a recording, so its end isn't spent waiting for it.</summary>
    public async Task Warm(string modelPath)
    {
        await _one.WaitAsync();
        try { Load(modelPath); }
        catch (Exception ex) { Verti.Services.DebugLog.Write($"whisper warm: {ex.Message}"); }
        finally { _one.Release(); }
    }

    private void Load(string modelPath)
    {
        if (_factory is not null && _path == modelPath) return;
        _factory?.Dispose();
        // On the discrete graphics card, with flash attention (about twice as fast there, the same text).
        _factory = WhisperFactory.FromPath(modelPath, new WhisperFactoryOptions { GpuDevice = VulkanDevices.Best(), UseFlashAttention = true });
        _path = modelPath;
    }

    /// <summary>Frees the model's memory; the next request loads it again.</summary>
    public void Unload()
    {
        if (!_one.Wait(0)) return; // busy
        try { _factory?.Dispose(); _factory = null; _path = null; }
        finally { _one.Release(); }
    }

    public void Dispose() => Unload();
}
