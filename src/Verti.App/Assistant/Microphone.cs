using NAudio.Wave;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// The default microphone as 16 kHz, 16-bit mono, the format Whisper and openWakeWord want. Open while anyone uses it
/// (the wake word listening, or a request being recorded); `Samples` arrives on NAudio's thread every 80 ms (1280
/// samples, openWakeWord's step).
/// </summary>
public sealed class Microphone : IDisposable
{
    public const int Rate = 16000;
    private WaveIn? _wave;
    private int _users;
    private readonly Lock _lock = new();

    /// <summary>Whether Windows has any recording device now.</summary>
    public static bool Any => WaveIn.DeviceCount > 0;

    public event Action<short[]>? Samples;
    /// <summary>The microphone stopped by itself (unplugged, taken away by Windows).</summary>
    public event Action<string>? Failed;

    /// <summary>Starts the microphone for one more user; false when there is none or Windows refuses it.</summary>
    public bool Open()
    {
        lock (_lock)
        {
            if (_users++ > 0) return true;
            try
            {
                _wave = new WaveIn { WaveFormat = new WaveFormat(Rate, 16, 1), BufferMilliseconds = 80, NumberOfBuffers = 4 };
                _wave.DataAvailable += OnData;
                _wave.RecordingStopped += (_, e) => { if (e.Exception is { } ex) { DebugLog.Write($"microphone stopped: {ex.Message}"); Failed?.Invoke(ex.Message); } };
                _wave.StartRecording();
                return true;
            }
            catch (Exception ex) when (ex is NAudio.MmException or InvalidOperationException)
            {
                DebugLog.Write($"no microphone: {ex.Message}");
                _wave?.Dispose();
                _wave = null;
                _users = 0;
                return false;
            }
        }
    }

    /// <summary>One user is done; the microphone stops with the last.</summary>
    public void Close()
    {
        lock (_lock)
        {
            if (_users == 0 || --_users > 0) return;
            try { _wave?.StopRecording(); } catch (NAudio.MmException) { }
            _wave?.Dispose();
            _wave = null;
        }
    }

    /// <summary>
    /// After `Failed`: lets the dead device go and forgets its users, so the next `Open` starts a microphone again.
    /// Without it a user that never closed (the wake word) would keep the count up and nothing would ever reopen it.
    /// </summary>
    public void Reset()
    {
        lock (_lock)
        {
            _users = 0;
            _wave?.Dispose();
            _wave = null;
        }
    }

    private void OnData(object? sender, WaveInEventArgs e)
    {
        var samples = new short[e.BytesRecorded / 2];
        Buffer.BlockCopy(e.Buffer, 0, samples, 0, samples.Length * 2);
        Samples?.Invoke(samples);
    }

    public void Dispose() => Reset();
}

/// <summary>
/// Collects one spoken request from the microphone's samples: it ends after a pause once speech has started, after
/// a while with no speech at all, at 15 seconds, or when stopped (the hotkey or mic button again).
/// Speech is told apart from room noise by loudness against a running estimate of the noise floor.
/// </summary>
public sealed class Utterance
{
    public const double MaxSeconds = 15, PauseSeconds = 1.2, NoSpeechSeconds = 6;
    private readonly List<short> _samples = [];
    private double _floor = -1; // the room's noise level (RMS), learned while no one speaks
    private double _heard, _silent; // seconds of speech so far; of quiet since the last speech
    public bool Done { get; private set; }
    /// <summary>Whether anything louder than the room was heard.</summary>
    public bool HasSpeech => _heard >= 0.25;

    /// <summary>Adds a block of samples; true once the request is complete.</summary>
    public bool Add(ReadOnlySpan<short> block)
    {
        if (Done || block.Length == 0) return Done;
        foreach (var s in block) _samples.Add(s);
        var seconds = (double)block.Length / Microphone.Rate;
        var rms = Rms(block);
        if (_floor < 0) _floor = rms;
        var loud = rms > Math.Max(_floor * 2.5, 300); // 300 of 32767: well below a voice at arm's length
        if (loud) { _heard += seconds; _silent = 0; }
        else
        {
            _silent += seconds;
            _floor = _floor * 0.95 + rms * 0.05;
        }
        var total = (double)_samples.Count / Microphone.Rate;
        Done = total >= MaxSeconds || (HasSpeech && _silent >= PauseSeconds) || (!HasSpeech && total >= NoSpeechSeconds);
        return Done;
    }

    public void Stop() => Done = true;

    /// <summary>The recording as floats in -1..1, as Whisper takes it.</summary>
    public float[] ToFloats() => _samples.Select(s => s / 32768f).ToArray();

    public static double Rms(ReadOnlySpan<short> block)
    {
        double sum = 0;
        foreach (var s in block) sum += (double)s * s;
        return block.Length == 0 ? 0 : Math.Sqrt(sum / block.Length);
    }
}
