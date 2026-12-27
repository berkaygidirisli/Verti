using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Google.Apis.Auth.OAuth2;
using Google.Apis.Auth.OAuth2.Flows;
using Google.Apis.Auth.OAuth2.Responses;
using Google.Apis.Calendar.v3;
using Google.Apis.Json;
using Google.Apis.Tasks.v1;
using Google.Apis.Util.Store;

namespace Verti.Services;

public sealed record GoogleAccount(string Key, string Email);

/// <summary>
/// Google sign-in (OAuth desktop flow in the system browser). Verti's own OAuth client (a Google Cloud "Desktop app"
/// client) is built into the program, so users only press Add account. The build embeds it from a google-client.json
/// that stays out of git (see Verti.App.csproj). A %AppData%\Verti\google-client.json, if present, is used instead.
/// </summary>
public static class GoogleAuth
{
    public static string ClientFile => Path.Combine(AppPaths.DataDir, "google-client.json");
    private const string EmbeddedClient = "Verti.google-client.json";
    /// <summary>True when the build carries Verti's OAuth client.</summary>
    public static bool HasEmbeddedClient => typeof(GoogleAuth).Assembly.GetManifestResourceInfo(EmbeddedClient) is not null;
    public static bool IsConfigured => File.Exists(ClientFile) || HasEmbeddedClient;

    // Calendar events and Tasks only, plus the email address to show which account this is.
    private static readonly string[] Scopes = ["openid", "email", CalendarService.Scope.CalendarEvents, TasksService.Scope.Tasks];
    // YouTube gets its own token per account (key + "yt", read-only): adding it never touches the Calendar/Tasks sign-in.
    private static readonly string[] YouTubeScopes = ["https://www.googleapis.com/auth/youtube.readonly"];
    private static string YouTubeKey(string key) => key + "yt";
    // Sync between devices, its own token per account too (key + "drive"): only Verti's hidden app folder in Drive,
    // never the owner's other Drive files.
    private static readonly string[] DriveScopes = ["https://www.googleapis.com/auth/drive.appdata"];
    private static string DriveKey(string key) => key + "drive";
    private static readonly IDataStore Store = new ProtectedTokenStore(Path.Combine(AppPaths.DataDir, "google"));

    private static ClientSecrets Secrets()
    {
        if (File.Exists(ClientFile)) return GoogleClientSecrets.FromFile(ClientFile).Secrets;
        using var stream = typeof(GoogleAuth).Assembly.GetManifestResourceStream(EmbeddedClient)
            ?? throw new FileNotFoundException("This build has no Google client and google-client.json is missing.", ClientFile);
        return GoogleClientSecrets.FromStream(stream).Secrets;
    }

    /// <summary>Opens the browser to sign in; returns the new account.</summary>
    public static async Task<GoogleAccount> SignInAsync(CancellationToken ct)
    {
        var key = Guid.NewGuid().ToString("N");
        var cred = await GoogleWebAuthorizationBroker.AuthorizeAsync(Secrets(), Scopes, key, ct, Store);
        return new GoogleAccount(key, EmailFrom(cred.Token.IdToken) ?? "Google account");
    }

    /// <summary>
    /// A sign-in made again for an account already here takes the account's key, so its YouTube and Drive permissions
    /// stay. Nothing is revoked at Google: that could end the sign-in just made, and the account's on other devices.
    /// </summary>
    public static async Task KeepKeyAsync(string newKey, string oldKey)
    {
        await Store.StoreAsync(oldKey, await Store.GetAsync<TokenResponse>(newKey));
        await Store.DeleteAsync<TokenResponse>(newKey);
    }

    /// <summary>Opens the browser to let Verti read this account's YouTube playlists.</summary>
    public static Task ConnectYouTubeAsync(string key, CancellationToken ct) => AskAsync(YouTubeKey(key), YouTubeScopes, ct);

    /// <summary>
    /// Asks in the browser. A saved permission is forgotten first: Google's broker opens no browser while one is
    /// saved, also one Google no longer accepts, and the button would do nothing.
    /// </summary>
    private static async Task AskAsync(string key, string[] scopes, CancellationToken ct)
    {
        await Store.DeleteAsync<TokenResponse>(key);
        await GoogleWebAuthorizationBroker.AuthorizeAsync(Secrets(), scopes, key, ct, Store);
    }

    /// <summary>The saved YouTube permission, without opening a browser. Null = not connected.</summary>
    public static Task<UserCredential?> LoadYouTubeAsync(string key, CancellationToken ct) => LoadAsync(YouTubeKey(key), YouTubeScopes, ct);

    /// <summary>Opens the browser to let Verti keep its sync file in this account's Drive (app folder only).</summary>
    public static Task ConnectDriveAsync(string key, CancellationToken ct) => AskAsync(DriveKey(key), DriveScopes, ct);

    /// <summary>The saved Drive permission, without opening a browser. Null = not connected.</summary>
    public static Task<UserCredential?> LoadDriveAsync(string key, CancellationToken ct) => LoadAsync(DriveKey(key), DriveScopes, ct);

    /// <summary>The saved sign-in, without opening a browser. Null = sign in again.</summary>
    public static Task<UserCredential?> LoadAsync(string key, CancellationToken ct) => LoadAsync(key, Scopes, ct);

    private static async Task<UserCredential?> LoadAsync(string key, string[] scopes, CancellationToken ct)
    {
        var flow = new GoogleAuthorizationCodeFlow(new GoogleAuthorizationCodeFlow.Initializer
        {
            ClientSecrets = Secrets(), Scopes = scopes, DataStore = Store,
        });
        var token = await flow.LoadTokenAsync(key, ct);
        return token is null ? null : new UserCredential(flow, key, token);
    }

    /// <summary>Revokes the sign-in (and its YouTube and Drive permissions) at Google if possible, and always forgets them here.</summary>
    public static async Task SignOutAsync(string key)
    {
        await RevokeAsync(YouTubeKey(key), YouTubeScopes);
        await RevokeAsync(DriveKey(key), DriveScopes);
        await RevokeAsync(key, Scopes);
    }

    private static async Task RevokeAsync(string key, string[] scopes)
    {
        try
        {
            if (IsConfigured && await LoadAsync(key, scopes, CancellationToken.None) is { } cred)
                await cred.RevokeTokenAsync(CancellationToken.None);
        }
        catch (Exception ex)
        {
            DebugLog.Write($"google revoke failed: {ex.Message}");
        }
        await Store.DeleteAsync<TokenResponse>(key);
    }

    // The id token comes straight from Google's token endpoint over TLS, so reading it without checking the signature is fine (OpenID Connect 3.1.3.7).
    private static string? EmailFrom(string? idToken)
    {
        var parts = idToken?.Split('.');
        if (parts is not { Length: 3 }) return null;
        try
        {
            var payload = parts[1].Replace('-', '+').Replace('_', '/');
            payload = payload.PadRight(payload.Length + (4 - payload.Length % 4) % 4, '=');
            using var doc = JsonDocument.Parse(Convert.FromBase64String(payload));
            return doc.RootElement.TryGetProperty("email", out var e) ? e.GetString() : null;
        }
        catch (Exception) { return null; }
    }

    /// <summary>Google's token store, with each entry encrypted for this Windows user (DPAPI).</summary>
    private sealed class ProtectedTokenStore(string dir) : IDataStore
    {
        private string FileFor<T>(string key)
        {
            // Keys are our own GUIDs; anything else is refused rather than used in a path.
            if (key.Length is 0 or > 64 || !key.All(char.IsAsciiLetterOrDigit)) throw new ArgumentException("bad token key");
            return Path.Combine(dir, $"{typeof(T).Name}-{key}.bin");
        }

        public Task StoreAsync<T>(string key, T value)
        {
            Directory.CreateDirectory(dir);
            var json = Encoding.UTF8.GetBytes(NewtonsoftJsonSerializer.Instance.Serialize(value));
            File.WriteAllBytes(FileFor<T>(key), ProtectedData.Protect(json, null, DataProtectionScope.CurrentUser));
            return Task.CompletedTask;
        }

        public Task<T> GetAsync<T>(string key)
        {
            var file = FileFor<T>(key);
            if (!File.Exists(file)) return Task.FromResult(default(T)!);
            var json = ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser);
            return Task.FromResult(NewtonsoftJsonSerializer.Instance.Deserialize<T>(Encoding.UTF8.GetString(json)));
        }

        public Task DeleteAsync<T>(string key)
        {
            File.Delete(FileFor<T>(key));
            return Task.CompletedTask;
        }

        public Task ClearAsync()
        {
            if (Directory.Exists(dir)) foreach (var f in Directory.GetFiles(dir, "*.bin")) File.Delete(f);
            return Task.CompletedTask;
        }
    }
}
