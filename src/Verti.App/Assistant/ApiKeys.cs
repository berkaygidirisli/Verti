using System.IO;
using System.Security.Cryptography;
using System.Text;
using Verti.Services;

namespace Verti.Assistant;

/// <summary>
/// The API keys for the assistant's online models (an OpenAI-compatible API, the Claude API), each encrypted for this
/// Windows user with DPAPI in %AppData%\Verti\assistant-&lt;provider&gt;.key, like the Glances password. A key goes from
/// Settings to here and never back to the page; the page only learns whether one is saved.
/// </summary>
public static class ApiKeys
{
    public static readonly string[] Providers = ["openai", "claude"];

    private static string FileOf(string provider) => Path.Combine(AppPaths.DataDir, $"assistant-{provider}.key");

    public static bool Has(string provider) => Providers.Contains(provider) && File.Exists(FileOf(provider));

    /// <summary>
    /// Two API addresses on the same server (scheme, host and port). A key was typed for one server: when the address
    /// moves to another, the host forgets it instead of sending it there.
    /// </summary>
    public static bool SameServer(string a, string b) =>
        Uri.TryCreate(a, UriKind.Absolute, out var x) && Uri.TryCreate(b, UriKind.Absolute, out var y)
        && Uri.Compare(x, y, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;

    /// <summary>Saves the key (trimmed); an empty one removes it.</summary>
    public static void Set(string provider, string key)
    {
        if (!Providers.Contains(provider)) return;
        key = key.Trim();
        if (key.Length == 0) File.Delete(FileOf(provider));
        else File.WriteAllBytes(FileOf(provider), ProtectedData.Protect(Encoding.UTF8.GetBytes(key), null, DataProtectionScope.CurrentUser));
    }

    /// <summary>The key, or null when none is saved or it can't be read (another Windows user, a copied file).</summary>
    public static string? Get(string provider)
    {
        try
        {
            return Has(provider) ? Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(FileOf(provider)), null, DataProtectionScope.CurrentUser)) : null;
        }
        catch (CryptographicException) { return null; }
    }
}
