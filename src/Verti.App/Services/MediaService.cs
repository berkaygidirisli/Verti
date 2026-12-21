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
/// <para>
/// Every read hands out Windows objects that only .NET's finalizer thread lets go of later (the WinRT wrappers hold a
/// reference of their own that code can't release), and Verti has crashed there twice, inside Windows' media library. So
/// it reads as little as it can: events that come together are answered by one read (<see cref="Soon"/>), a position
/// report doesn't read the title and cover again, and <see cref="Stop"/> takes every handler off, sessions first, before
/// the program ends.
/// </para>
/// </summary>
public sealed class MediaService
{
    /// <summary>What the events since the last read asked for.</summary>
    [Flags]
    private enum Due { None = 0, Position = 1, Track = 2, Sessions = 4 }

    /// <summary>Events arrive in bursts (a new song raises five or six within a few ms); one read answers them all.</summary>
    private static readonly TimeSpan Settle = TimeSpan.FromMilliseconds(80);

    private const int MaxArtBytes = 2_000_000;

    private readonly Dispatcher _ui = Dispatcher.CurrentDispatcher;
    private readonly Action<object?> _post; // null = nothing playing
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _session;
    private readonly HashSet<GlobalSystemMediaTransportControlsSession> _watched = [];
    private readonly DispatcherTimer _volumeTimer = new() { Interval = TimeSpan.FromSeconds(3) };
    private readonly DispatcherTimer _soon = new() { Interval = Settle };
    private Due _due;
    private bool _stopped;
    private string _title = "", _artist = ""; // of the last full read; a position report sends them again
    private bool _trackDue; // a full read was asked for and hasn't finished: the next read is full too
    private string? _art;
    private int _pushes; // only the newest Push posts, so a slow older read can't bring back old art
    private float? _volume;

    public MediaService(Action<object?> post) => _post = post;

    public async Task StartAsync()
    {
        try
        {
            var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            if (_stopped) return; // the window closed while Windows answered
            _manager = manager;
            _manager.CurrentSessionChanged += OnCurrentSession;
            _manager.SessionsChanged += OnSessions;
            _soon.Tick += (_, _) => Settled();
            Choose();
            // The volume can change in the player or the Windows mixer, which raise no session event.
            _volumeTimer.Tick += (_, _) => { if (_session is { } s && AppVolume.Get(ProcessOf(s.SourceAppUserModelId)) != _volume) Push(full: false); };
            _volumeTimer.Start();
        }
        catch (Exception ex)
        {
            DebugLog.Write($"media session unavailable: {ex.Message}");
        }
    }

    /// <summary>Sends the current state again (e.g. when the UI loads).</summary>
    public void Refresh() => Push(full: true);

    /// <summary>
    /// Ends it, on the UI thread, in the order the objects depend on each other: no more reads, then the handlers on
    /// the shown session, on every watched session, and last on the manager that handed the sessions out. After this no
    /// event can call into a program that is closing.
    /// </summary>
    public void Stop()
    {
        if (_stopped) return;
        _stopped = true;
        _soon.Stop();
        _volumeTimer.Stop();
        _due = Due.None;
        _pushes++; // a read still waiting on Windows posts nothing
        Unfollow();
        _session = null;
        foreach (var s in _watched) Unsubscribe(() => s.PlaybackInfoChanged -= OnAnyPlayback);
        _watched.Clear();
        if (_manager is { } m)
            Unsubscribe(() =>
            {
                m.CurrentSessionChanged -= OnCurrentSession;
                m.SessionsChanged -= OnSessions;
            });
        _manager = null;
    }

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

    /// <summary>Moves the shown player to `ms` into its track, where the player lets Windows do that.</summary>
    public async void Seek(long ms)
    {
        if (_session is not { } s) return;
        try
        {
            var timeline = s.GetTimelineProperties();
            var length = timeline.EndTime - timeline.StartTime;
            if (length <= TimeSpan.Zero) return;
            var at = timeline.StartTime + TimeSpan.FromMilliseconds(Math.Clamp(ms, 0, (long)length.TotalMilliseconds));
            await s.TryChangePlaybackPositionAsync(at.Ticks);
        }
        catch (Exception ex) { DebugLog.Write($"media seek failed: {ex.Message}"); }
    }

    /// <summary>The player volume (0..1) in the Windows mixer. For a browser this is every tab of it.</summary>
    public void SetVolume(float level)
    {
        if (_session is not { } s) return;
        AppVolume.Set(ProcessOf(s.SourceAppUserModelId), level);
        _volume = AppVolume.Get(ProcessOf(s.SourceAppUserModelId));
    }

    private void OnCurrentSession(GlobalSystemMediaTransportControlsSessionManager sender, CurrentSessionChangedEventArgs args) => Later(Due.Sessions);

    private void OnSessions(GlobalSystemMediaTransportControlsSessionManager sender, SessionsChangedEventArgs args) => Later(Due.Sessions);

    /// <summary>From an event's background thread: notes what it asks for, on the UI thread.</summary>
    private void Later(Due what) => _ui.BeginInvoke(() => Soon(what));

    /// <summary>Notes what to read and waits a moment for the events that come with it.</summary>
    private void Soon(Due what)
    {
        if (_stopped) return;
        _due |= what;
        if (!_soon.IsEnabled) _soon.Start();
    }

    private void Settled()
    {
        _soon.Stop();
        var due = _due;
        _due = Due.None;
        // Another session taking over sends its own full state.
        if (due.HasFlag(Due.Sessions) && Choose()) return;
        if ((due & (Due.Track | Due.Position)) != 0) Push(full: due.HasFlag(Due.Track));
    }

    /// <summary>Keeps the shown session while it exists, unless it isn't playing and another one is. True = it moved to another.</summary>
    private bool Choose()
    {
        if (_manager is null) return false;
        var sessions = _manager.GetSessions();
        foreach (var s in sessions)
            if (_watched.Add(s)) s.PlaybackInfoChanged += OnAnyPlayback; // a player starting elsewhere takes over
        // A closed player's session must drop our handler before it is let go, not be released still subscribed.
        foreach (var s in _watched.Where(s => !sessions.Contains(s)).ToList())
        {
            Unsubscribe(() => s.PlaybackInfoChanged -= OnAnyPlayback);
            _watched.Remove(s);
        }

        // Each session's state is read once: every read is one more Windows object to let go of.
        var playing = sessions.Where(IsPlaying).ToList();
        var next = Pick(_session, sessions, playing, _manager.GetCurrentSession);
        if (next == _session) return false;
        Follow(next);
        return true;
    }

    /// <summary>
    /// The session to show: the shown one while it is still there, unless it isn't playing and another is; else the
    /// first one playing, else Windows' current one, else any. Windows is only asked for its current one when needed.
    /// </summary>
    internal static T? Pick<T>(T? shown, IReadOnlyList<T> sessions, IReadOnlyList<T> playing, Func<T?> current) where T : class
    {
        var comparer = EqualityComparer<T>.Default;
        if (shown is not null && sessions.Contains(shown, comparer) && (playing.Count == 0 || playing.Contains(shown, comparer)))
            return shown;
        return playing.FirstOrDefault() ?? current() ?? sessions.FirstOrDefault();
    }

    private static bool IsPlaying(GlobalSystemMediaTransportControlsSession s)
    {
        try { return s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing; }
        catch (Exception) { return false; } // the session can vanish mid-call
    }

    private void OnAnyPlayback(GlobalSystemMediaTransportControlsSession sender, object args) => Later(Due.Sessions);

    private void Follow(GlobalSystemMediaTransportControlsSession? next)
    {
        Unfollow();
        _session = next;
        (_title, _artist, _art, _trackDue) = ("", "", null, false);
        if (_session is { } s)
        {
            s.MediaPropertiesChanged += OnTrack;
            s.PlaybackInfoChanged += OnTrack;
            s.TimelinePropertiesChanged += OnPosition;
            DebugLog.Write($"media session: {s.SourceAppUserModelId}");
        }
        Push(full: true);
    }

    private void Unfollow()
    {
        if (_session is { } old)
            Unsubscribe(() =>
            {
                old.MediaPropertiesChanged -= OnTrack;
                old.PlaybackInfoChanged -= OnTrack;
                old.TimelinePropertiesChanged -= OnPosition;
            });
    }

    // A new song, its cover arriving a moment later, play and pause: the title and cover are read again.
    private void OnTrack(GlobalSystemMediaTransportControlsSession sender, object args) => Later(Due.Track);

    // Players report the position every second or so while playing: the title and cover stay as they were read.
    private void OnPosition(GlobalSystemMediaTransportControlsSession sender, object args) => Later(Due.Position);

    /// <summary>Removes event handlers from a session; a player that has closed can refuse (its process is gone).</summary>
    private static void Unsubscribe(Action remove)
    {
        try { remove(); }
        catch (Exception ex) { DebugLog.Write($"media unsubscribe failed: {ex.Message}"); }
    }

    /// <summary>Reads the shown session and sends it. <paramref name="full"/> = its title and cover too, else only what moves.</summary>
    private async void Push(bool full)
    {
        if (_stopped) return;
        var s = _session;
        var id = ++_pushes;
        if (s is null) { _post(null); return; }
        // A read that starts while a full one still waits on Windows replaces it, so it has to be full as well.
        full = _trackDue |= full;
        try
        {
            if (full)
            {
                var props = await s.TryGetMediaPropertiesAsync();
                if (s != _session || id != _pushes) return; // switched, or a newer Push started, while waiting
                // Read with every title: players often send the new title first and its art a moment later.
                var art = await ReadArt(props.Thumbnail);
                if (s != _session || id != _pushes) return;
                _title = props.Title ?? "";
                _artist = string.IsNullOrEmpty(props.Artist) ? props.AlbumArtist ?? "" : props.Artist;
                _art = art;
                _trackDue = false;
            }
            var playback = s.GetPlaybackInfo();
            var controls = playback.Controls;
            var timeline = s.GetTimelineProperties();
            var app = AppName(s.SourceAppUserModelId);

            _volume = AppVolume.Get(ProcessOf(s.SourceAppUserModelId));
            var duration = timeline.EndTime - timeline.StartTime;
            _post(new
            {
                app,
                title = _title,
                artist = _artist,
                playing = playback.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing,
                canPlayPause = controls.IsPlayPauseToggleEnabled,
                canNext = controls.IsNextEnabled,
                canPrevious = controls.IsPreviousEnabled,
                // Many players (browsers included) don't let Windows change these: the UI shows them off.
                canRepeat = controls.IsRepeatEnabled,
                repeat = playback.AutoRepeatMode switch
                {
                    MediaPlaybackAutoRepeatMode.List => "list",
                    MediaPlaybackAutoRepeatMode.Track => "track",
                    _ => "none",
                },
                canSeek = controls.IsPlaybackPositionEnabled && duration > TimeSpan.Zero,
                canShuffle = controls.IsShuffleEnabled,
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
        if (id.Contains("msedgewebview2")) return "msedgewebview2"; // Verti's own players (My music, YouTube), not the Edge browser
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
