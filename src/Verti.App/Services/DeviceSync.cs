using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Threading;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// Sync between devices through the active Google account: each device keeps its records in its own file,
/// `verti-sync-&lt;device&gt;.json`, in Drive's hidden app folder (only Verti can see it), and reads the others' files
/// (Services/DeviceSyncData.cs merges them). Runs on the UI thread, like GoogleSync; only the network calls are awaited.
/// It runs at start-up, every 5 minutes and 5 s after a local edit, while the setting is on and Drive is allowed.
/// </summary>
public sealed class DeviceSync
{
    private const string Prefix = "verti-sync-";
    private const long KeepDeletions = 365L * 24 * 3600 * 1000;
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30), MaxResponseContentBufferSize = 32 << 20 };

    private readonly AppSettings _settings;
    private readonly SqliteConnection _db;
    private readonly Action<object> _onState;
    private readonly Action<HashSet<string>> _onApplied; // what other devices changed here: table names, "settings:<name>"
    private readonly DispatcherTimer _every = new() { Interval = TimeSpan.FromMinutes(5) };
    private readonly DispatcherTimer _soon = new() { Interval = TimeSpan.FromSeconds(5) };
    private readonly Dictionary<string, (string Md5, string Device, Dictionary<string, SyncEntry> Index)> _cache = [];
    private CancellationTokenSource? _connecting;
    private bool _running, _again, _connected;
    private string? _error, _uploaded, _uploadedFor;
    private DateTimeOffset? _lastSync;
    private int _devices;

    public DeviceSync(AppSettings settings, string dbPath, Action<object> onState, Action<HashSet<string>> onApplied)
    {
        (_settings, _onState, _onApplied) = (settings, onState, onApplied);
        _db = new SqliteConnection($"Data Source={dbPath}");
        _db.Open();
        _every.Tick += (_, _) => SyncNow();
        _soon.Tick += (_, _) => { _soon.Stop(); SyncNow(); };
        _every.Start();
    }

    private GoogleAccount? Active => _settings.GoogleAccounts.FirstOrDefault(a => a.Key == _settings.GoogleActive);

    /// <summary>The `deviceSync` message.</summary>
    public object State() => new
    {
        on = _settings.DeviceSync,
        account = Active?.Email,
        connected = _connected,
        connecting = _connecting is not null,
        busy = _running,
        error = _error,
        lastSync = _lastSync,
        devices = _devices,
    };

    private void Send() => _onState(State());

    /// <summary>The switch in Settings → General. Turning it on asks Google for the app folder if it isn't allowed yet.</summary>
    public async void SetOn(bool on)
    {
        _settings.DeviceSync = on;
        SettingsStore.Save(_settings);
        _error = null;
        if (on && Active is { } account && await GoogleAuth.LoadDriveAsync(account.Key, CancellationToken.None) is null) Connect();
        else SyncNow();
        Send();
    }

    public async void Connect()
    {
        if (Active is not { } account || !GoogleAuth.IsConfigured || _connecting is not null) return;
        _connecting = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        _error = null;
        Send();
        try { await GoogleAuth.ConnectDriveAsync(account.Key, _connecting.Token); }
        catch (Exception ex)
        {
            if (ex is not OperationCanceledException) _error = Strings.T("Google sign-in didn't finish.");
            DebugLog.Write($"drive connect failed: {ex.Message}");
        }
        finally { _connecting = null; }
        SyncNow();
        Send();
    }

    public void CancelConnect() => _connecting?.Cancel();

    /// <summary>A local edit: sync a few seconds later, so a burst of edits goes in one run.</summary>
    public void LocalChanged()
    {
        if (!_settings.DeviceSync) return;
        _soon.Stop();
        _soon.Start();
    }

    public async void SyncNow()
    {
        if (!_settings.DeviceSync || Active is not { } account || !GoogleAuth.IsConfigured) { _connected = false; return; }
        if (_running) { _again = true; return; }
        _running = true;
        Send();
        try
        {
            var cred = await GoogleAuth.LoadDriveAsync(account.Key, CancellationToken.None);
            _connected = cred is not null;
            if (cred is not null)
            {
                await RunAsync(account, await cred.GetAccessTokenForRequestAsync());
                _error = null;
                _lastSync = DateTimeOffset.Now;
            }
        }
        catch (Google.Apis.Auth.OAuth2.Responses.TokenResponseException ex)
        {
            // Google no longer accepts the saved permission: Settings shows "Allow Google Drive" again.
            _connected = false;
            DebugLog.Write($"drive token: {ex.Message}");
        }
        catch (Exception ex)
        {
            _error = ex is HttpRequestException or TaskCanceledException ? Strings.T("Can't reach Google Drive.") : Strings.T("Sync failed: {0}", ex.Message);
            DebugLog.Write($"device sync failed: {ex}");
        }
        finally
        {
            _running = false;
            Send();
        }
        if (_again) { _again = false; SyncNow(); }
    }

    private async Task RunAsync(GoogleAccount account, string token)
    {
        var state = LoadState(AppPaths.DataDir, account);
        if (_uploadedFor != account.Email) (_uploaded, _uploadedFor) = (null, account.Email);
        var files = await ListAsync(token);
        var others = new List<(string, Dictionary<string, SyncEntry>)>();
        string? ownId = null;
        DateTimeOffset? ownModified = null;
        foreach (var f in files)
        {
            var device = f.Name[Prefix.Length..^".json".Length];
            if (device == state.Device) { if (ownId is null) (ownId, ownModified) = (f.Id, f.Modified); continue; }
            if (IsAbandoned(f.Modified, DateTimeOffset.UtcNow)) continue;
            if (!_cache.TryGetValue(f.Id, out var cached) || cached.Md5 != f.Md5)
            {
                var text = await DownloadAsync(token, f.Id);
                cached = (f.Md5, device, ReadIndex(JsonNode.Parse(text)?["records"] as JsonObject));
                _cache[f.Id] = cached;
            }
            others.Add((device, cached.Index));
        }
        _devices = others.Count + 1;

        // Everything below runs without awaiting, so no edit comes in between reading and writing verti.db.
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var index = state.Index;
        DeviceSyncData.DropAged(index, DateTime.Today);
        DeviceSyncData.Record(index, DeviceSyncData.Collect(_db, _settings, DateTime.Today), now, !state.Synced, others.Count > 0);
        var changes = DeviceSyncData.Merge(index, state.Device, others, DateTime.Today);
        if (changes.Count > 0)
        {
            var skipped = new List<string>();
            var changed = DeviceSyncData.Apply(_db, _settings, changes, skipped);
            // A row that couldn't be written here is not this device's to keep or to delete: it is tried again next time.
            foreach (var key in skipped) index.Remove(key);
            // Keep the index in this device's own spelling of what was applied (numbers, order), so it isn't seen as a new edit.
            var local = DeviceSyncData.Collect(_db, _settings, DateTime.Today);
            foreach (var key in changes.Keys)
                if (index.TryGetValue(key, out var e) && local.TryGetValue(key, out var mine) && e.D is not null) index[key] = e with { D = mine.DeepClone() };
            if (changed.Any(c => c.StartsWith("settings:"))) SettingsStore.Save(_settings);
            if (changed.Count > 0) _onApplied(changed);
        }
        DeviceSyncData.Prune(index, now - KeepDeletions);
        state = state with { Synced = true };
        SaveState(AppPaths.DataDir, state);

        var body = WriteIndex(state.Device, index);
        // Written again every month even when nothing changed, so the other devices can tell it from an abandoned file.
        if (ownId is null || body != _uploaded || ownModified is not { } written || DateTimeOffset.UtcNow - written > TimeSpan.FromDays(30))
        {
            await UploadAsync(token, ownId, Prefix + state.Device + ".json", body);
            _uploaded = body;
        }
    }

    /// <summary>
    /// Whether this device's records belong to `account`. They are tied to the email: the sign-in's key is a new
    /// random id on every sign-in, so "add the account again" would look like another account, make this device
    /// start over as a new one, and let the other devices' older values win over its latest changes. A state file
    /// from before holds the key; it counts while that sign-in is still the active one.
    /// </summary>
    internal static bool SameAccount(string? saved, GoogleAccount account) =>
        saved is not null && (string.Equals(saved, account.Email, StringComparison.OrdinalIgnoreCase) || saved == account.Key);

    /// <summary>
    /// A file its device hasn't written for as long as deletions are kept: a device that is gone (Windows installed
    /// again, a lost device-sync.json). The others have dropped their deletion markers by now, so a row deleted long
    /// ago that is still in such a file would come back as new on every device. It isn't read.
    /// </summary>
    internal static bool IsAbandoned(DateTimeOffset? modified, DateTimeOffset now) =>
        modified is { } m && (now - m).TotalMilliseconds > KeepDeletions;

    // ── this device's index: one file per Google account, %AppData%\Verti\device-sync-<account>.json ──

    internal sealed record LocalState(string Device, string? Account, bool Synced, Dictionary<string, SyncEntry> Index);

    private const string LegacyState = "device-sync.json"; // the one file of before, for whichever account synced last

    /// <summary>The account's state file, named by its email (as a hash: an email isn't a safe file name).</summary>
    internal static string StateFile(string dir, string email) => Path.Combine(dir, "device-sync-"
        + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(email.Trim().ToLowerInvariant())))[..16].ToLowerInvariant() + ".json");

    /// <summary>
    /// What this device has for `account`. Each account keeps its own file and none is ever thrown away: with one
    /// file for all, switching to a second account and back made this device start over as a new one, and the other
    /// devices' older values won over its latest changes. The device id is the same for every account.
    /// </summary>
    internal static LocalState LoadState(string dir, GoogleAccount account)
    {
        if (Read(StateFile(dir, account.Email)) is { } own) return own with { Account = account.Email };
        var legacy = Read(Path.Combine(dir, LegacyState));
        // The same account signed in again is not another one (SameAccount).
        if (legacy is not null && SameAccount(legacy.Account, account)) return legacy with { Account = account.Email };
        string? device = legacy?.Device;
        try { device ??= Directory.EnumerateFiles(dir, "device-sync-*.json").Select(Read).FirstOrDefault(s => s is not null)?.Device; }
        catch (IOException) { }
        return new(device ?? Guid.NewGuid().ToString("N"), account.Email, false, []);
    }

    private static LocalState? Read(string file)
    {
        try
        {
            if (File.Exists(file) && JsonNode.Parse(File.ReadAllText(file)) is JsonObject o && o["device"]?.GetValue<string>() is { Length: > 0 } device)
                return new(device, o["account"]?.GetValue<string>(), o["synced"]?.GetValue<bool>() == true, ReadIndex(o["records"] as JsonObject));
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or IOException)
        {
            DebugLog.Write($"device sync state unreadable, starting over: {ex.Message}");
        }
        return null;
    }

    internal static void SaveState(string dir, LocalState s)
    {
        var o = new JsonObject { ["device"] = s.Device, ["account"] = s.Account, ["synced"] = s.Synced, ["records"] = Records(s.Index) };
        var file = StateFile(dir, s.Account ?? "");
        SettingsStore.WriteSafely(file, o.ToJsonString());
        // The file of before has moved into its account's own file; another account's stays until that account is back.
        var legacy = Path.Combine(dir, LegacyState);
        try { if (File.Exists(file) && Read(legacy) is { } old && string.Equals(old.Account, s.Account, StringComparison.OrdinalIgnoreCase)) File.Delete(legacy); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    internal static Dictionary<string, SyncEntry> ReadIndex(JsonObject? records)
    {
        var index = new Dictionary<string, SyncEntry>();
        if (records is null) return index;
        foreach (var (key, value) in records)
            if (value is JsonObject e && e["at"] is JsonValue at && at.TryGetValue<long>(out var ms))
                index[key] = new(ms, e["d"]?.DeepClone());
        return index;
    }

    internal static string WriteIndex(string device, Dictionary<string, SyncEntry> index) =>
        new JsonObject { ["v"] = 1, ["device"] = device, ["records"] = Records(index) }.ToJsonString();

    private static JsonObject Records(Dictionary<string, SyncEntry> index)
    {
        var records = new JsonObject();
        foreach (var (key, e) in index.OrderBy(p => p.Key, StringComparer.Ordinal))
            records[key] = new JsonObject { ["at"] = e.At, ["d"] = e.D?.DeepClone() };
        return records;
    }

    // ── Drive's app folder (REST v3) ──

    private sealed record DriveFile(string Id, string Name, string Md5, DateTimeOffset? Modified);

    private static async Task<List<DriveFile>> ListAsync(string token)
    {
        var files = new List<DriveFile>();
        string? page = null;
        do
        {
            var url = "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=100&fields=nextPageToken,files(id,name,md5Checksum,modifiedTime)"
                + "&q=" + Uri.EscapeDataString($"name contains '{Prefix}' and trashed = false") + (page is null ? "" : "&pageToken=" + Uri.EscapeDataString(page));
            using var doc = JsonDocument.Parse(await SendAsync(token, new HttpRequestMessage(HttpMethod.Get, url)));
            foreach (var f in doc.RootElement.GetProperty("files").EnumerateArray())
            {
                var name = f.GetProperty("name").GetString() ?? "";
                if (name.StartsWith(Prefix) && name.EndsWith(".json") && name.Length > Prefix.Length + 5)
                    files.Add(new(f.GetProperty("id").GetString()!, name, f.TryGetProperty("md5Checksum", out var md5) ? md5.GetString() ?? "" : "",
                        f.TryGetProperty("modifiedTime", out var at) && at.TryGetDateTimeOffset(out var modified) ? modified : null));
            }
            page = doc.RootElement.TryGetProperty("nextPageToken", out var next) ? next.GetString() : null;
        } while (page is not null);
        return files;
    }

    private static Task<string> DownloadAsync(string token, string id) =>
        SendAsync(token, new HttpRequestMessage(HttpMethod.Get, $"https://www.googleapis.com/drive/v3/files/{Uri.EscapeDataString(id)}?alt=media"));

    private static Task<string> UploadAsync(string token, string? id, string name, string body)
    {
        var json = new StringContent(body, Encoding.UTF8, "application/json");
        if (id is not null)
            return SendAsync(token, new HttpRequestMessage(HttpMethod.Patch, $"https://www.googleapis.com/upload/drive/v3/files/{Uri.EscapeDataString(id)}?uploadType=media") { Content = json });
        var meta = new StringContent(new JsonObject { ["name"] = name, ["parents"] = new JsonArray("appDataFolder") }.ToJsonString(), Encoding.UTF8, "application/json");
        var multipart = new MultipartContent("related") { meta, json };
        return SendAsync(token, new HttpRequestMessage(HttpMethod.Post, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart") { Content = multipart });
    }

    private static async Task<string> SendAsync(string token, HttpRequestMessage request)
    {
        using (request)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await Http.SendAsync(request);
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode) throw new InvalidOperationException($"Drive answered {(int)response.StatusCode}");
            return text;
        }
    }
}
