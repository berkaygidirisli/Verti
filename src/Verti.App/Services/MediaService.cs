using System.IO;
using System.Windows.Threading;
using Windows.Media;
using Windows.Media.Control;

namespace Verti.Services;

/// <summary>
/// Now playing, from Windows' media session (SMTC): whatever player Windows shows in its media flyout
/// (YouTube Music in a browser, Spotify, ...). Session events arrive on background threads and are handled on the UI thread.
/// It stays with the player it shows, paused or not, and only moves to another player when that one starts playing
/// (Windows' own "current session" jumps around, e.g. to a paused stream while the next song loads).
/// </summary>
public sealed class MediaService
{
    private const int MaxArtBytes = 2_000_000;

    private readonly Dispatcher _ui = Dispatcher.CurrentDispatcher;
    private readonly Action<object?> _post; // null = nothing playing
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _session;
    private readonly HashSet<GlobalSystemMediaTransportControlsSession> _watched = [];
    private readonly DispatcherTimer _volumeTimer = new() { Interval = TimeSpan.FromSeconds(3) };
    private string? _art;
    private int _pushes; // only the newest Push posts, so a slow older read can't bring back old art
    private float? _volume;

    public MediaService(Action<object?> post) => _post = post;

    public async Task StartAsync()
    {
        try
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            _manager.CurrentSessionChanged += (_, _) => _ui.BeginInvoke(Choose);
            _manager.SessionsChanged += (_, _) => _ui.BeginInvoke(Choose);
            Choose();
            // The volume can change in the player or the Windows mixer, which raise no session event.
            _volumeTimer.Tick += (_, _) => { if (_session is { } s && AppVolume.Get(ProcessOf(s.SourceAppUserModelId)) != _volume) Push(); };
            _volumeTimer.Start();
        }
        catch (Exception ex)
        {
            DebugLog.Write($"media session unavailable: {ex.Message}");
        }
    }

    /// <summary>Sends the current state again (e.g. when the UI loads).</summary>
    public void Refresh() => Push();

    public async void Control(string action)
    {
        if (_session is not { } s) return;
        try
        {
            _ = action switch
            {
                "playPause" => await s.TryTogglePlayPauseAsync(),
                "next" => await s.TrySkipNextAsync(),
                "previous" => await s.TrySkipPreviousAsync(),
                // Off -> whole list -> this track -> off, like most players.
                "repeat" => await s.TryChangeAutoRepeatModeAsync(s.GetPlaybackInfo().AutoRepeatMode switch
                {
                    MediaPlaybackAutoRepeatMode.List => MediaPlaybackAutoRepeatMode.Track,
                    MediaPlaybackAutoRepeatMode.Track => MediaPlaybackAutoRepeatMode.None,
                    _ => MediaPlaybackAutoRepeatMode.List,
                }),
                "shuffle" => await s.TryChangeShuffleActiveAsync(s.GetPlaybackInfo().IsShuffleActive != true),
                _ => false,
            };
        }
        catch (Exception ex) { DebugLog.Write($"media control failed: {ex.Message}"); }
    }

    /// <summary>The player volume (0..1) in the Windows mixer. For a browser this is every tab of it.</summary>
    public void SetVolume(float level)
    {
        if (_session is not { } s) return;
        AppVolume.Set(ProcessOf(s.SourceAppUserModelId), level);
        _volume = AppVolume.Get(ProcessOf(s.SourceAppUserModelId));
    }

    /// <summary>Keeps the shown session while it exists, unless it isn't playing and another one is.</summary>
    private void Choose()
    {
        if (_manager is null) return;
        var sessions = _manager.GetSessions();
        foreach (var s in sessions)
            if (_watched.Add(s)) s.PlaybackInfoChanged += OnAnyPlayback; // a player starting elsewhere takes over
        // A closed player's session must drop our handler before it is let go, not be released still subscribed.
        foreach (var s in _watched.Where(s => !sessions.Contains(s)).ToList())
        {
            Unsubscribe(() => s.PlaybackInfoChanged -= OnAnyPlayback);
            _watched.Remove(s);
        }

        var playing = sessions.FirstOrDefault(IsPlaying);
        var keep = _session is { } cur && sessions.Contains(cur) && (playing is null || IsPlaying(cur));
        var next = keep ? _session : playing ?? _manager.GetCurrentSession() ?? sessions.FirstOrDefault();
        if (next != _session) Follow(next);
    }

    private static bool IsPlaying(GlobalSystemMediaTransportControlsSession s)
    {
        try { return s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing; }
        catch (Exception) { return false; } // the session can vanish mid-call
    }

    private void OnAnyPlayback(GlobalSystemMediaTransportControlsSession sender, object args) => _ui.BeginInvoke(Choose);

    private void Follow(GlobalSystemMediaTransportControlsSession? next)
    {
        if (_session is { } old)
            Unsubscribe(() =>
            {
                old.MediaPropertiesChanged -= OnChanged;
                old.PlaybackInfoChanged -= OnChanged;
                old.TimelinePropertiesChanged -= OnChanged;
            });
        _session = next;
        if (_session is { } s)
        {
            s.MediaPropertiesChanged += OnChanged;
            s.PlaybackInfoChanged += OnChanged;
            s.TimelinePropertiesChanged += OnChanged;
            DebugLog.Write($"media session: {s.SourceAppUserModelId}");
        }
        Push();
    }

    private void OnChanged(GlobalSystemMediaTransportControlsSession sender, object args) => _ui.BeginInvoke(Push);

    /// <summary>Removes event handlers from a session; a player that has closed can refuse (its process is gone).</summary>
    private static void Unsubscribe(Action remove)
    {
        try { remove(); }
        catch (Exception ex) { DebugLog.Write($"media unsubscribe failed: {ex.Message}"); }
    }

    private async void Push()
    {
        var s = _session;
        var id = ++_pushes;
        if (s is null) { _post(null); return; }
        try
        {
            var props = await s.TryGetMediaPropertiesAsync();
            if (s != _session || id != _pushes) return; // switched, or a newer Push started, while waiting
            var playback = s.GetPlaybackInfo();
            var timeline = s.GetTimelineProperties();
            var app = AppName(s.SourceAppUserModelId);

            // Read every time: players often send the new title first and its art a moment later.
            _art = await ReadArt(props.Thumbnail);
            if (s != _session || id != _pushes) return;

            _volume = AppVolume.Get(ProcessOf(s.SourceAppUserModelId));
            var duration = timeline.EndTime - timeline.StartTime;
            _post(new
            {
                app,
                title = props.Title ?? "",
                artist = string.IsNullOrEmpty(props.Artist) ? props.AlbumArtist ?? "" : props.Artist,
                playing = playback.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing,
                canPlayPause = playback.Controls.IsPlayPauseToggleEnabled,
                canNext = playback.Controls.IsNextEnabled,
                canPrevious = playback.Controls.IsPreviousEnabled,
                // Many players (browsers included) don't let Windows change these: the UI shows them off.
                canRepeat = playback.Controls.IsRepeatEnabled,
                repeat = playback.AutoRepeatMode switch
                {
                    MediaPlaybackAutoRepeatMode.List => "list",
                    MediaPlaybackAutoRepeatMode.Track => "track",
                    _ => "none",
                },
                canShuffle = playback.Controls.IsShuffleEnabled,
                shuffle = playback.IsShuffleActive == true,
                volume = _volume, // null = the player has no sound output right now
                // Players report the position now and then; the UI moves it on between reports.
                positionMs = duration > TimeSpan.Zero ? (long)(timeline.Position - timeline.StartTime).TotalMilliseconds : 0,
                durationMs = duration > TimeSpan.Zero ? (long)duration.TotalMilliseconds : 0,
                updatedAt = timeline.LastUpdatedTime,
                art = _art,
            });
        }
        catch (Exception ex)
        {
            DebugLog.Write($"media read failed: {ex.Message}"); // the session can vanish mid-read
        }
    }

    /// <summary>Album art as a data: URL, or null.</summary>
    private static async Task<string?> ReadArt(Windows.Storage.Streams.IRandomAccessStreamReference? thumbnail)
    {
        if (thumbnail is null) return null;
        try
        {
            using var stream = await thumbnail.OpenReadAsync();
            if (stream.Size is 0 or > MaxArtBytes) return null;
            using var ms = new MemoryStream();
            await stream.AsStreamForRead().CopyToAsync(ms);
            var type = string.IsNullOrEmpty(stream.ContentType) ? "image/png" : stream.ContentType;
            return $"data:{type};base64,{Convert.ToBase64String(ms.ToArray())}";
        }
        catch (Exception) { return null; }
    }

    /// <summary>The process that plays the session's sound, e.g. "brave" for YouTube Music installed from Brave.</summary>
    internal static string ProcessOf(string? aumid)
    {
        var id = (aumid ?? "").ToLowerInvariant();
        if (id.Contains("brave")) return "brave";
        if (id.Contains("msedge")) return "msedge";
        if (id.Contains("chrome")) return "chrome";
        if (id.Contains("spotify")) return "spotify";
        if (id.Contains("firefox") || id.Contains("308046b0af4a39cb")) return "firefox";
        return Path.GetFileNameWithoutExtension((aumid ?? "").Split('!')[0]);
    }

    /// <summary>A readable player name from the app id Windows reports, e.g. "Brave", "Spotify".</summary>
    internal static string AppName(string? aumid)
    {
        var id = (aumid ?? "").ToLowerInvariant();
        if (id.Contains("cinhimbnkkaeohfgghhklpknlkffjgod")) return "YouTube Music"; // the YouTube Music web app installed from a Chromium browser
        if (id.Contains("spotify")) return "Spotify";
        if (id.Contains("brave")) return "Brave";
        if (id.Contains("msedgewebview2")) return "Verti"; // My music, from Verti's own WebView2 (before the Edge check)
        if (id.Contains("msedge")) return "Edge";
        if (id.Contains("chrome")) return "Chrome";
        if (id.Contains("firefox") || id.Contains("308046b0af4a39cb")) return "Firefox";
        var name = Path.GetFileNameWithoutExtension((aumid ?? "").Split('!')[0]);
        return name.Length is > 0 and <= 30 ? name : "Media";
    }
}
