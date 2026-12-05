using System.IO;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// Widget layouts live in %AppData%\Verti\layouts\, one file per monitor and orientation.
/// The host stores the UI's JSON as is; the UI validates it when loading.
/// </summary>
public static class LayoutStore
{
    // shortcut: keyed by device name (\\.\DISPLAY2), which can change when monitors are re-plugged; key by EDID id if that bites.
    public static string PathFor(string device, bool portrait)
    {
        var dir = Path.Combine(AppPaths.DataDir, "layouts");
        Directory.CreateDirectory(dir);
        var name = new string(device.Where(char.IsLetterOrDigit).ToArray());
        return Path.Combine(dir, $"{name}-{(portrait ? "portrait" : "landscape")}.json");
    }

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
