using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Verti.Services;

/// <summary>
/// What the host serves to a built card's frame, at an address of its own so that nothing there counts as Verti's
/// page (MainWindow.IsOwnPage): the box and the card kit from wwwroot/kit, the fonts, and each card's code and style
/// from the store, as https://cards.verti.local/card/&lt;id&gt;/card.js and card.css. Nothing else is answered: no
/// other file of Verti, and no path a card could make up.
/// </summary>
public static class CardBox
{
    public const string Origin = "https://cards.verti.local/";

    /// <summary>
    /// The box's policy, also in kit/box.html itself (a test keeps the two the same): the kit's and the card's own
    /// files, and nothing fetched, sent or opened.
    /// </summary>
    public const string Policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; " +
        "media-src 'self' data: blob:; base-uri 'none'; form-action 'none'";

    private static readonly Dictionary<string, string> Kit = new()
    {
        ["/kit/box.html"] = "text/html; charset=utf-8", ["/kit/kit.js"] = "text/javascript; charset=utf-8", ["/kit/kit.css"] = "text/css; charset=utf-8",
        ["/fonts/fonts.css"] = "text/css; charset=utf-8",
    };

    /// <summary>The file at `uri` and its type, or null: one of the kit's files, a bundled font, or a built card's code or style.</summary>
    public static (byte[] Body, string Type)? Answer(string uri, string wwwroot, Func<string, CustomCard?> card)
    {
        if (!uri.StartsWith(Origin, StringComparison.OrdinalIgnoreCase) || !Uri.TryCreate(uri, UriKind.Absolute, out var parsed)) return null;
        var path = parsed.AbsolutePath;
        try
        {
            if (Kit.TryGetValue(path, out var type)) return (File.ReadAllBytes(Path.Combine(wwwroot, path[1..].Replace('/', Path.DirectorySeparatorChar))), type);
            if (Regex.Match(path, @"^/fonts/([a-z0-9-]+\.woff2)$") is { Success: true } font)
                return (File.ReadAllBytes(Path.Combine(wwwroot, "fonts", font.Groups[1].Value)), "font/woff2");
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        if (Regex.Match(path, @"^/card/([a-z0-9-]{1,40})/card\.(js|css)$") is not { Success: true } m || card(m.Groups[1].Value) is not { View: "app" } c) return null;
        return m.Groups[2].Value == "js" ? (Encoding.UTF8.GetBytes(c.Code), "text/javascript; charset=utf-8") : (Encoding.UTF8.GetBytes(c.Style), "text/css; charset=utf-8");
    }

    /// <summary>
    /// The answer's headers. The frame has no origin (it is sandboxed), so its modules and fonts load as from
    /// elsewhere and need the allow-origin line; the files are no secret from Verti's page, the only other reader.
    /// </summary>
    public static string Headers(string type) =>
        $"Content-Type: {type}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff" +
        (type.StartsWith("text/html", StringComparison.Ordinal) ? $"\r\nContent-Security-Policy: {Policy}" : "");
}
