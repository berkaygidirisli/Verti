using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

namespace Verti.Assistant;

/// <summary>
/// The wake word, with openWakeWord's models through ONNX Runtime, on this PC. Each 80 ms of sound (1280 samples at
/// 16 kHz) becomes mel-spectrogram frames (melspectrogram.onnx), the last 76 frames one speech embedding
/// (embedding_model.onnx), and the last 16 embeddings (about 1.3 s) the word model's score from 0 to 1. This is
/// openWakeWord's own streaming pipeline (openwakeword/utils.py, AudioFeatures), written out in C#.
/// </summary>
public sealed class WakeWord : IDisposable
{
    public const int Step = 1280; // samples per prediction
    private const int MelWindow = 76, MelStride = 8, MelBins = 32, EmbeddingSize = 96;
    private readonly InferenceSession _melspec, _embedding, _word;
    private readonly string _melIn, _embIn, _wordIn;
    private readonly int _frames; // embeddings the word model looks at (16 for openWakeWord's models)
    private readonly List<float> _raw = [];      // the last samples, enough for the next melspectrogram
    private readonly List<float[]> _mel = [];    // mel frames, newest last
    private readonly List<float[]> _features = []; // embeddings, newest last
    private readonly List<short> _pending = [];
    private DateTime _quietUntil;

    /// <summary>How sure the model must be (openWakeWord's default threshold).</summary>
    public double Threshold { get; set; } = 0.5;

    public WakeWord(string melspecPath, string embeddingPath, string wordPath)
    {
        var options = new SessionOptions { IntraOpNumThreads = 1, InterOpNumThreads = 1 }; // light: it runs all the time
        _melspec = new InferenceSession(melspecPath, options);
        _embedding = new InferenceSession(embeddingPath, options);
        _word = new InferenceSession(wordPath, options);
        _melIn = _melspec.InputMetadata.Keys.First();
        _embIn = _embedding.InputMetadata.Keys.First();
        _wordIn = _word.InputMetadata.Keys.First();
        var shape = _word.InputMetadata[_wordIn].Dimensions;
        _frames = shape.Length >= 2 && shape[1] > 0 ? shape[1] : 16;
        for (var i = 0; i < MelWindow; i++) _mel.Add(Enumerable.Repeat(1f, MelBins).ToArray()); // as openWakeWord starts
    }

    /// <summary>Feeds microphone samples; true when the wake word was just heard.</summary>
    public bool Feed(ReadOnlySpan<short> samples)
    {
        foreach (var s in samples) _pending.Add(s);
        var heard = false;
        while (_pending.Count >= Step)
        {
            var chunk = _pending.GetRange(0, Step);
            _pending.RemoveRange(0, Step);
            if (Score(chunk) >= Threshold && DateTime.UtcNow >= _quietUntil)
            {
                heard = true;
                _quietUntil = DateTime.UtcNow.AddSeconds(2); // one word, one wake
                _features.Clear(); // the same sound must not wake it again
            }
        }
        return heard;
    }

    /// <summary>The word model's score for the latest 80 ms (0 until it has heard enough).</summary>
    private float Score(List<short> chunk)
    {
        // openWakeWord feeds int16 values as floats, unscaled, with 480 samples of the previous chunk before them.
        _raw.AddRange(chunk.Select(s => (float)s));
        if (_raw.Count > Step + 480) _raw.RemoveRange(0, _raw.Count - (Step + 480));
        var audio = new DenseTensor<float>(_raw.ToArray(), [1, _raw.Count]);
        using (var mel = _melspec.Run([NamedOnnxValue.CreateFromTensor(_melIn, audio)]))
        {
            var values = mel.First().AsEnumerable<float>().ToArray(); // [1, 1, frames, 32]
            for (var f = 0; f + MelBins <= values.Length; f += MelBins)
                _mel.Add(values.Skip(f).Take(MelBins).Select(v => v / 10 + 2).ToArray()); // openWakeWord's transform
        }
        if (_mel.Count > 10 * 97) _mel.RemoveRange(0, _mel.Count - 10 * 97);

        var window = new DenseTensor<float>([1, MelWindow, MelBins, 1]);
        for (var i = 0; i < MelWindow; i++)
            for (var b = 0; b < MelBins; b++) window[0, i, b, 0] = _mel[_mel.Count - MelWindow + i][b];
        using (var emb = _embedding.Run([NamedOnnxValue.CreateFromTensor(_embIn, window)]))
            _features.Add(emb.First().AsEnumerable<float>().Take(EmbeddingSize).ToArray());
        if (_features.Count > 120) _features.RemoveRange(0, _features.Count - 120);
        if (_features.Count < _frames) return 0;

        var input = new DenseTensor<float>([1, _frames, EmbeddingSize]);
        for (var i = 0; i < _frames; i++)
            for (var k = 0; k < EmbeddingSize; k++) input[0, i, k] = _features[_features.Count - _frames + i][k];
        using var score = _word.Run([NamedOnnxValue.CreateFromTensor(_wordIn, input)]);
        return score.First().AsEnumerable<float>().First();
    }

    public void Dispose()
    {
        _melspec.Dispose();
        _embedding.Dispose();
        _word.Dispose();
    }
}
