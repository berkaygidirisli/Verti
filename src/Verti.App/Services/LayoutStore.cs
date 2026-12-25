using System.IO;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// Widget layouts live in %AppData%\Verti\layouts\, one file per monitor and orientation.
/// The host stores the UI's JSON as is; the UI validates it when loading.
/// </summary>
public static class LayoutStore
{
    /// <summary>
    /// Named after the monitor's lasting id (its model and connector: VSC0E39-5195adbcb0UID4355-portrait.json), as the
    /// device name (\\.\DISPLAY2) can be another screen's after a restart. A layout from before, named after the
    /// device, is copied over once.
    /// </summary>
    public static string PathFor(string id, string device, bool portrait)
    {
        var dir = Path.Combine(AppPaths.DataDir, "layouts");
        Directory.CreateDirectory(dir);
        var suffix = $"-{(portrait ? "portrait" : "landscape")}.json";
        var old = Path.Combine(dir, Clean(device) + suffix);
        // \\?\DISPLAY#VSC0E39#5&195adbcb&0&UID4355#{class}: the model and the connector
        if (id.Split('#') is not [_, var model, var port, ..] || Clean(model + port) is not { Length: > 0 }) return old;
        var path = Path.Combine(dir, $"{Clean(model)}-{Clean(port)}{suffix}");
        if (!File.Exists(path) && File.Exists(old)) File.Copy(old, path);
        return path;
    }

    private static string Clean(string text) => new(text.Where(char.IsAsciiLetterOrDigit).ToArray());

    public static JsonElement? Load(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            return doc.RootElement.Clone();
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Verti: layout unreadable, using default. {ex.Message}");
            return null;
        }
    }

    public static void Save(string path, JsonElement layout) => SettingsStore.WriteSafely(path, layout.GetRawText());
}
