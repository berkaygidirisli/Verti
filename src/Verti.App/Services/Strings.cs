using System.IO;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// The host's own texts (tray menu, file dialogs, sync and server messages) in the chosen language. English is written
/// in the code; Turkish comes from wwwroot/i18n/tr.json (English text → Turkish), the same table the page uses.
/// </summary>
public static class Strings
{
    private static readonly Dictionary<string, string> Turkish = Load();

    /// <summary>"en" or "tr".</summary>
    public static string Language { get; set; } = "en";

    /// <summary>The text in the current language, with {0}, {1}… filled from <paramref name="args"/>. Missing → English.</summary>
    public static string T(string en, params object[] args)
    {
        var text = Language == "tr" && Turkish.TryGetValue(en, out var tr) ? tr : en;
        for (var i = 0; i < args.Length; i++) text = text.Replace("{" + i + "}", args[i]?.ToString());
        return text;
    }

    private static Dictionary<string, string> Load()
    {
        try
        {
            using var file = File.OpenRead(Path.Combine(AppContext.BaseDirectory, "wwwroot", "i18n", "tr.json"));
            return JsonSerializer.Deserialize<Dictionary<string, string>>(file) ?? [];
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException)
        {
            DebugLog.Write($"Turkish texts unreadable: {ex.Message}");
            return [];
        }
    }
}
