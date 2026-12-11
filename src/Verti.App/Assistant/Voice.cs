using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.RegularExpressions;
using SherpaOnnx;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Media.SpeechSynthesis;
using Windows.Storage.Streams;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// Speaks the assistant's replies: with a Piper voice (natural, offline, through sherpa-onnx) for the reply's language,
/// Turkish or English, or with a Windows voice (WinRT speech synthesis; Turkish only when one is installed in
/// Settings → Time and language → Speech). Either way the sound plays through a MediaPlayer.
/// </summary>
public sealed partial class Voice : IDisposable
{
    private readonly MediaPlayer _player = new();
    private readonly Dictionary<string, OfflineTts> _piper = []; // by folder, loaded once (about a second each)
    private readonly SemaphoreSlim _one = new(1, 1);
    private SpeechSynthesizer? _synth;
    private int _saying; // the latest Say; an older one still synthesizing stays quiet

    /// <summary>Speaks `text` with the Piper voice in `voiceFolder` (null: a Windows voice) for `language`.</summary>
    public async Task Say(string text, string language, string? voiceFolder)
    {
        text = Speakable(text);
        if (text.Length == 0) return;
        var mine = Interlocked.Increment(ref _saying);
        try
        {
            IRandomAccessStream stream;
            string type;
            if (voiceFolder is not null)
            {
                var wav = await Task.Run(async () =>
                {
                    await _one.WaitAsync();
                    try { return Wave(Piper(voiceFolder).Generate(text, 1.0f, 0)); }
                    finally { _one.Release(); }
                });
                var memory = new InMemoryRandomAccessStream();
                await memory.WriteAsync(wav.AsBuffer());
                memory.Seek(0);
                (stream, type) = (memory, "audio/wav");
            }
            else
            {
                _synth ??= new SpeechSynthesizer();
                var prefix = language == "tr" ? "tr" : "en";
                if (!_synth.Voice.Language.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                    && SpeechSynthesizer.AllVoices.FirstOrDefault(v => v.Language.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) is { } voice)
                    _synth.Voice = voice;
                var synthesized = await _synth.SynthesizeTextToStreamAsync(text);
                (stream, type) = (synthesized, synthesized.ContentType);
            }
            if (mine != _saying) return; // a newer reply (or Stop) came meanwhile
            _player.Source = MediaSource.CreateFromStream(stream, type);
            _player.Play();
        }
        catch (Exception ex) { DebugLog.Write($"voice: {ex.Message}"); } // no voice, or audio is off: the text is on screen anyway
    }

    private OfflineTts Piper(string folder)
    {
        if (_piper.TryGetValue(folder, out var tts)) return tts;
        var config = new OfflineTtsConfig();
        config.Model.Vits.Model = Directory.GetFiles(folder, "*.onnx").First();
        config.Model.Vits.Tokens = Path.Combine(folder, "tokens.txt");
        config.Model.Vits.DataDir = Path.Combine(folder, "espeak-ng-data");
        config.Model.NumThreads = 2;
        config.MaxNumSentences = 1;
        return _piper[folder] = new OfflineTts(config);
    }

    /// <summary>Samples (-1..1) as a 16-bit mono WAV file in memory.</summary>
    private static byte[] Wave(OfflineTtsGeneratedAudio audio)
    {
        var samples = audio.Samples;
        using var ms = new MemoryStream(44 + samples.Length * 2);
        using var w = new BinaryWriter(ms);
        w.Write("RIFF"u8); w.Write(36 + samples.Length * 2); w.Write("WAVE"u8);
        w.Write("fmt "u8); w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(audio.SampleRate); w.Write(audio.SampleRate * 2); w.Write((short)2); w.Write((short)16);
        w.Write("data"u8); w.Write(samples.Length * 2);
        foreach (var s in samples) w.Write((short)Math.Clamp(s * 32767f, -32768f, 32767f));
        w.Flush();
        return ms.ToArray();
    }

    /// <summary>The reply's language: Turkish when it has Turkish letters or words, English when it has English words, else `fallback`.</summary>
    public static string LanguageOf(string text, string fallback)
    {
        if (TurkishLetters().IsMatch(text) || TurkishWords().Matches(text).Count >= 1) return "tr";
        if (EnglishWords().Matches(text).Count >= 1) return "en";
        return fallback == "tr" ? "tr" : "en";
    }

    /// <summary>The reply as it should be read: without Markdown's marks, code blocks or link addresses.</summary>
    public static string Speakable(string text)
    {
        text = Regex.Replace(text, @"```.*?```", " ", RegexOptions.Singleline);
        text = Regex.Replace(text, @"\[([^\]]+)\]\([^)]*\)", "$1");
        text = Regex.Replace(text, @"^\s*(#{1,6}|[-*+•]|\d{1,3}[.)])\s+", "", RegexOptions.Multiline);
        text = Regex.Replace(text, @"[*_`~]+", "");
        text = Regex.Replace(text, @"(?<=[.:!?;,])\s*\n\s*", " "); // a line that ends a sentence already
        text = Regex.Replace(text, @"\s*\n\s*", ". ");
        text = Regex.Replace(text, @"(\.\s*){2,}", ". ");
        return Regex.Replace(text, @"\s+", " ").Trim();
    }

    [GeneratedRegex("[ğĞıİşŞ]")]
    private static partial Regex TurkishLetters();
    [GeneratedRegex(@"\b(bir|ve|bu|için|var|yok|değil|ekledim|sildim|tamam|yarın|bugün|saat)\b", RegexOptions.IgnoreCase)]
    private static partial Regex TurkishWords();
    [GeneratedRegex(@"\b(the|and|you|your|is|are|added|removed|done|today|tomorrow|at)\b", RegexOptions.IgnoreCase)]
    private static partial Regex EnglishWords();

    /// <summary>Stops speaking, e.g. when a new request starts.</summary>
    public void Stop()
    {
        Interlocked.Increment(ref _saying);
        try { _player.Pause(); _player.Source = null; } catch (Exception ex) { DebugLog.Write($"voice: {ex.Message}"); }
    }

    /// <summary>Frees the Piper voices (with the other models, after a while unused).</summary>
    public void Unload()
    {
        if (!_one.Wait(0)) return;
        try { foreach (var tts in _piper.Values) tts.Dispose(); _piper.Clear(); }
        finally { _one.Release(); }
    }

    public void Dispose()
    {
        _player.Dispose();
        _synth?.Dispose();
        Unload();
    }
}
