using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Media.SpeechSynthesis;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// Speaks the assistant's replies with a Windows voice (WinRT speech synthesis, part of Windows): a Turkish one for
/// Turkish when one is installed (Settings → Time and language → Speech), else the default voice.
/// </summary>
public sealed class Voice : IDisposable
{
    private readonly MediaPlayer _player = new();
    private SpeechSynthesizer? _synth;

    public async Task Say(string text, string language)
    {
        if (text.Trim().Length == 0) return;
        try
        {
            _synth ??= new SpeechSynthesizer();
            var prefix = language == "tr" ? "tr" : "en";
            if (!_synth.Voice.Language.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                && SpeechSynthesizer.AllVoices.FirstOrDefault(v => v.Language.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) is { } voice)
                _synth.Voice = voice;
            var stream = await _synth.SynthesizeTextToStreamAsync(text);
            _player.Source = MediaSource.CreateFromStream(stream, stream.ContentType);
            _player.Play();
        }
        catch (Exception ex) { DebugLog.Write($"voice: {ex.Message}"); } // no voice installed, or audio is off: the text is on screen anyway
    }

    /// <summary>Stops speaking, e.g. when a new request starts.</summary>
    public void Stop()
    {
        try { _player.Pause(); _player.Source = null; } catch (Exception ex) { DebugLog.Write($"voice: {ex.Message}"); }
    }

    public void Dispose()
    {
        _player.Dispose();
        _synth?.Dispose();
    }
}
