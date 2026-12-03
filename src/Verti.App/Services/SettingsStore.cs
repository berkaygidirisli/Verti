using System.IO;
using System.Text.Json;

namespace Verti.Services;

public static class AppPaths
{
    public static string DataDir
    {
        get
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Verti");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }
}

public sealed class AppSettings
{
    public string Theme { get; set; } = "cream";
    public bool Animations { get; set; } = true;
    public string UserName { get; set; } = "";
    /// <summary>Device name like \\.\DISPLAY2. Null = first portrait monitor.</summary>
    public string? MonitorDevice { get; set; }
    /// <summary>Home server running Glances, e.g. "192.168.1.20" (port 61208 when none is given). Empty = no card data.</summary>
    public string ServerAddress { get; set; } = "";
    /// <summary>Folders the photo album shows, subfolders included.</summary>
    public List<string> PhotoFolders { get; set; } = [];
    /// <summary>Signed-in Google accounts; their tokens are in %AppData%\Verti\google, encrypted.</summary>
    public List<GoogleAccount> GoogleAccounts { get; set; } = [];
    /// <summary>Key of the account that syncs. Null = none.</summary>
    public string? GoogleActive { get; set; }
}

/// <summary>Settings live in %AppData%\Verti\settings.json.</summary>
public static class SettingsStore
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private static string FilePath => Path.Combine(AppPaths.DataDir, "settings.json");

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(FilePath))
                return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath), Options) ?? new AppSettings();
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Verti: settings unreadable, using defaults. {ex.Message}");
        }
        return new AppSettings();
    }

    public static void Save(AppSettings settings) =>
        File.WriteAllText(FilePath, JsonSerializer.Serialize(settings, Options));
}
