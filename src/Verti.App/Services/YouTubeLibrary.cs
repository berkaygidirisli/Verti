using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// The active Google account's YouTube playlists (read-only), for the music card's YouTube tab. The UI plays them in
/// YouTube's embedded player, given as video ids (Videos): the player can't open a private playlist (Liked videos is
/// always one), and ignores a new playlist id once one has loaded. Runs on the UI thread.
/// Needs "YouTube Data API v3" turned on in the owner's Google Cloud project.
/// </summary>
public sealed class YouTubeLibrary(AppSettings settings, Action<object> post, Action<object> postVideos)
{
    private const string Api = "https://www.googleapis.com/youtube/v3/";
    private const int MaxPages = 4; // 200 playlists
    // shortcut: the first 1,000 songs of a playlist (about 7 s to fetch); the player plays 200 of them at a time anyway.
    private const int MaxVideoPages = 20;
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };

    private CancellationTokenSource? _connecting;
    private bool _connected, _busy;
    private string? _error;
    private List<object> _playlists = [];

    private GoogleAccount? Active => settings.GoogleAccounts.FirstOrDefault(a => a.Key == settings.GoogleActive);

    /// <summary>Loads the playlists if this account allowed YouTube, and sends the state.</summary>
    public async void Refresh()
    {
        if (_busy) return; // the running load sends the state when done
        var account = Active;
        _connected = false;
        _playlists = [];
        if (account is null || !GoogleAuth.IsConfigured) { Send(); return; }
        _busy = true;
        _error = null;
        Send();
        try
        {
            if (await GoogleAuth.LoadYouTubeAsync(account.Key, CancellationToken.None) is { } cred)
            {
                var token = await cred.GetAccessTokenForRequestAsync();
                var list = await Playlists(token);
                if (Active?.Key == account.Key) { _playlists = list; _connected = true; }
            }
        }
        catch (Exception ex)
        {
            _error = ex is HttpRequestException ? ex.Message : Strings.T("Couldn't load YouTube playlists.");
            DebugLog.Write($"youtube load failed: {ex.Message}");
        }
        finally
        {
            _busy = false;
            Send();
        }
    }

    /// <summary>Opens the browser to let Verti read the active account's YouTube playlists.</summary>
    public async void Connect()
    {
        if (Active is not { } account || !GoogleAuth.IsConfigured || _connecting is not null) return;
        _connecting = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        _error = null;
        Send();
        try { await GoogleAuth.ConnectYouTubeAsync(account.Key, _connecting.Token); }
        catch (Exception ex)
        {
            if (ex is not OperationCanceledException) _error = Strings.T("YouTube sign-in didn't finish.");
            DebugLog.Write($"youtube connect failed: {ex.Message}");
        }
        finally { _connecting = null; }
        Refresh();
    }

    public void CancelConnect() => _connecting?.Cancel();

    /// <summary>Sends the playable videos of one of the active account's playlists, in order, as { id, items, error }.</summary>
    public async void SendVideos(string playlistId)
    {
        if (Active is not { } account) return;
        List<string> items = [];
        string? error = null;
        try
        {
            if (await GoogleAuth.LoadYouTubeAsync(account.Key, CancellationToken.None) is { } cred)
                items = await Videos(await cred.GetAccessTokenForRequestAsync(), playlistId);
        }
        catch (Exception ex)
        {
            error = ex is HttpRequestException ? ex.Message : Strings.T("Couldn't load this playlist.");
            DebugLog.Write($"youtube videos failed: {ex.Message}");
        }
        postVideos(new { id = playlistId, items, error });
    }

    private static async Task<List<string>> Videos(string token, string playlistId)
    {
        var result = new List<string>();
        string? page = null;
        for (var i = 0; i < MaxVideoPages; i++)
        {
            using var doc = await Get(token, "playlistItems?part=contentDetails&maxResults=50&playlistId=" + Uri.EscapeDataString(playlistId)
                + (page is null ? "" : "&pageToken=" + Uri.EscapeDataString(page)));
            foreach (var item in doc.RootElement.GetProperty("items").EnumerateArray())
            {
                var details = item.GetProperty("contentDetails");
                // Deleted and private videos have no publish date; the player would stop on them.
                if (details.TryGetProperty("videoPublishedAt", out _) && details.GetProperty("videoId").GetString() is { Length: > 0 } video)
                    result.Add(video);
            }
            page = doc.RootElement.TryGetProperty("nextPageToken", out var next) ? next.GetString() : null;
            if (page is null) break;
        }
        return result;
    }

    private void Send() => post(new
    {
        configured = GoogleAuth.IsConfigured,
        account = Active?.Email,
        connected = _connected,
        connecting = _connecting is not null,
        busy = _busy,
        error = _error,
        playlists = _playlists,
    });

    /// <summary>The account's own playlists plus "Liked videos", as { id, title, count }.</summary>
    private static async Task<List<object>> Playlists(string token)
    {
        var result = new List<object>();
        using (var channel = await Get(token, "channels?part=contentDetails&mine=true"))
        {
            var items = channel.RootElement.GetProperty("items");
            if (items.GetArrayLength() > 0
                && items[0].GetProperty("contentDetails").GetProperty("relatedPlaylists").TryGetProperty("likes", out var likes)
                && likes.GetString() is { Length: > 0 } likesId)
                result.Add(new { id = likesId, title = Strings.T("Liked videos"), count = (int?)null });
        }

        string? page = null;
        for (var i = 0; i < MaxPages; i++)
        {
            using var doc = await Get(token, "playlists?part=snippet,contentDetails&mine=true&maxResults=50"
                + (page is null ? "" : "&pageToken=" + Uri.EscapeDataString(page)));
            foreach (var p in doc.RootElement.GetProperty("items").EnumerateArray())
                result.Add(new
                {
                    id = p.GetProperty("id").GetString(),
                    title = p.GetProperty("snippet").GetProperty("title").GetString(),
                    count = p.GetProperty("contentDetails").GetProperty("itemCount").GetInt32(),
                });
            page = doc.RootElement.TryGetProperty("nextPageToken", out var next) ? next.GetString() : null;
            if (page is null) break;
        }
        return result;
    }

    private static async Task<JsonDocument> Get(string token, string path)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, Api + path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var res = await Http.SendAsync(req);
        var body = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            // Google's message says what to fix, e.g. "YouTube Data API v3 has not been used in project ... or it is disabled".
            string? message = null, reason = null;
            try
            {
                var error = JsonDocument.Parse(body).RootElement.GetProperty("error");
                message = error.GetProperty("message").GetString();
                if (error.TryGetProperty("errors", out var list) && list.GetArrayLength() > 0) reason = list[0].GetProperty("reason").GetString();
            }
            catch (Exception) { }
            if (reason == "accessNotConfigured")
                message = "Turn on \"YouTube Data API v3\" for your project in Google Cloud Console (APIs & Services → Library), wait a few minutes, then try again.";
            throw new HttpRequestException(message ?? $"YouTube answered {(int)res.StatusCode}.");
        }
        return JsonDocument.Parse(body);
    }
}
