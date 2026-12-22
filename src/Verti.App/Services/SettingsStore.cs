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

/// <summary>A theme the owner made: a color per token, "#RRGGBB" (keys as in themes.js).</summary>
public sealed class CustomTheme
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public Dictionary<string, string> Colors { get; set; } = [];
}

public sealed class AppSettings
{
    public string Theme { get; set; } = "cream";
    public bool Animations { get; set; } = true;
    public string UserName { get; set; } = "";
    /// <summary>"en" or "tr" (Services/Strings.cs, wwwroot/i18n/tr.json).</summary>
    public string Language { get; set; } = "en";
    /// <summary>Device name like \\.\DISPLAY2. Null = first portrait monitor.</summary>
    public string? MonitorDevice { get; set; }
    /// <summary>The chosen monitor's lasting id (MonitorInfo.Id), which wins over the device name. Null = a choice from before it, or none.</summary>
    public string? MonitorId { get; set; }
    /// <summary>Home server running Glances, e.g. "192.168.1.20" (port 61208 when none is given). Empty = no card data.</summary>
    public string ServerAddress { get; set; } = "";
    /// <summary>Folders the photo album shows, subfolders included.</summary>
    public List<string> PhotoFolders { get; set; } = [];
    /// <summary>Folders the music card's My music tab plays, subfolders included.</summary>
    public List<string> MusicFolders { get; set; } = [];
    /// <summary>The owner's own themes, in the order made. `Theme` is "cream", "ember", "vice" or one of their ids.</summary>
    public List<CustomTheme> CustomThemes { get; set; } = [];
    /// <summary>The one custom theme of before (id "custom"): moved into CustomThemes on load.</summary>
    public Dictionary<string, string>? CustomTheme { get; set; }
    /// <summary>Shows Ember between sunset and sunrise, whatever Theme is.</summary>
    public bool EmberAtNight { get; set; }
    /// <summary>Sunrise and sunset from Windows location even without EmberAtNight (asked for on the astrology card).</summary>
    public bool UseLocation { get; set; }
    /// <summary>A place chosen on the astrology card for sunrise and sunset; it wins over Windows location. Null = none.</summary>
    public Place? Place { get; set; }
    /// <summary>Animations stop when Windows' "Animation effects" is off (prefers-reduced-motion).</summary>
    public bool FollowReducedMotion { get; set; } = true;
    /// <summary>Animations and polling pause while a fullscreen app, game or presentation is in front.</summary>
    public bool PauseWhenFullscreen { get; set; } = true;
    /// <summary>Size of the whole dashboard on top of Windows' own display scaling (WebView2 zoom), 0.5..2.</summary>
    public double Scale { get; set; } = 1;
    /// <summary>Layout-mode hotkey: RegisterHotKey modifiers (Alt 1, Ctrl 2, Shift 4, Win 8) and virtual key.</summary>
    public uint HotkeyModifiers { get; set; } = 0x8 | 0x4;
    public uint HotkeyKey { get; set; } = 0x44; // D
    /// <summary>Picture behind the cards, shown while BackgroundOn.</summary>
    public string BackgroundImage { get; set; } = "";
    public bool BackgroundOn { get; set; }
    /// <summary>The background is the Windows wallpaper of Verti's monitor instead of BackgroundImage.</summary>
    public bool BackgroundWallpaper { get; set; }
    /// <summary>With a background on: how much of it shows through the theme color (100 = all), and how see-through cards are (0 = solid), in %.</summary>
    public int BackgroundTransparency { get; set; } = 100;
    public int CardTransparency { get; set; } = 15;
    /// <summary>The whole page's fonts: headings and numbers, and body text (one of the page's list).</summary>
    public string HeadingFont { get; set; } = "Space Grotesk";
    public string TextFont { get; set; } = "Inter";
    /// <summary>Clock and date: font family (one of the page's list), 12- or 24-hour clock, date as long, medium or short.</summary>
    public string ClockFont { get; set; } = "Space Grotesk";
    public string DateFont { get; set; } = "Inter";
    public bool Clock24 { get; set; } = true;
    public string DateFormat { get; set; } = "long";
    /// <summary>Layout: cards float up to fill gaps (true), or stay where they are dropped (false).</summary>
    public bool SnapCards { get; set; }
    /// <summary>Signed-in Google accounts; their tokens are in %AppData%\Verti\google, encrypted.</summary>
    public List<GoogleAccount> GoogleAccounts { get; set; } = [];
    /// <summary>Key of the account that syncs. Null = none.</summary>
    public string? GoogleActive { get; set; }
    /// <summary>Hydration card: daily target and the two quick-add sizes in ml, reminder every N minutes (0 = off).</summary>
    public int HydrationTarget { get; set; } = 2000;
    public List<int> HydrationSizes { get; set; } = [250, 500];
    public int HydrationRemind { get; set; }
    /// <summary>Diet card: the daily kcal goal, and grams of protein, carbs and fat (0 = no goal for it).</summary>
    public int DietKcal { get; set; } = 2000;
    public int DietProtein { get; set; }
    public int DietCarbs { get; set; }
    public int DietFat { get; set; }
    /// <summary>Minutes before a timed event its reminder shows; 0 = no event reminders (EventStore.RemindChoices).</summary>
    public int EventRemind { get; set; } = 10;
    /// <summary>The astrology card's birth date, `YYYY-MM-DD` ("" = not set); the page works out the sun sign from it.</summary>
    public string BirthDate { get; set; } = "";
    /// <summary>False until the first-run setup is finished; a settings.json from before it counts as set up.</summary>
    public bool SetupDone { get; set; } = true;
    /// <summary>Sync between devices through the active Google account's Drive (Services/DeviceSync.cs). Each device's own choice.</summary>
    public bool DeviceSync { get; set; }

    // ---------- Voice assistant (Assistant/) ----------
    /// <summary>The assistant is on: its hotkey, the mic button, the wake word if chosen.</summary>
    public bool AssistantOn { get; set; } = true;
    /// <summary>The assistant's hotkey, as HotkeyModifiers/HotkeyKey. Win + Shift + A by default.</summary>
    public uint AssistantHotkeyModifiers { get; set; } = 0x8 | 0x4;
    public uint AssistantHotkeyKey { get; set; } = 0x41; // A
    /// <summary>What language Whisper listens for: "auto", "en" or "tr".</summary>
    public string AssistantSpeech { get; set; } = "auto";
    /// <summary>The wake word: "off", "verti" (the shipped "Hey Verti"), "jarvis" (openWakeWord's ready-made "Hey Jarvis") or "custom" (AssistantWakeModel).</summary>
    public string AssistantWake { get; set; } = "off";
    public string AssistantWakeModel { get; set; } = "";
    /// <summary>Replies are spoken by a Windows voice too.</summary>
    public bool AssistantVoice { get; set; } = true;
    /// <summary>`piper` (natural voices, downloaded) or `windows` (the voices installed in Windows).</summary>
    public string AssistantVoiceEngine { get; set; } = "piper";
    /// <summary>The Piper voices by name: Turkish `fahrettin`, `fettah` or `dfki`; English `ryan`, `amy`, `lessac` or `alba`.</summary>
    public string AssistantVoiceTr { get; set; } = "fahrettin";
    public string AssistantVoiceEn { get; set; } = "ryan";
    /// <summary>
    /// The AI model the owner connected: "none", "server" (OpenAI-compatible) or "claude". Verti runs no model itself
    /// (it did until 2026-12-22: "builtin" or "file" in an older settings.json counts as "none").
    /// </summary>
    public string AssistantBackend { get; set; } = "none";
    /// <summary>An OpenAI-compatible API root (e.g. http://192.168.1.20:11434/v1) and the model name it knows.</summary>
    public string AssistantServerUrl { get; set; } = "";
    public string AssistantServerModel { get; set; } = "";
    public string AssistantClaudeModel { get; set; } = "claude-opus-5-5";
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
            if (File.Exists(FilePath) && JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath), Options) is { } s)
            {
                if (s.CustomTheme is { } old && s.CustomThemes.Count == 0)
                    s.CustomThemes.Add(new() { Id = "custom", Name = "Custom", Colors = old });
                s.CustomTheme = null;
                return s;
            }
        }
        catch (Exception ex)
        {
            // Verti starts with defaults, and the next change saved would write them over the real file: keep a copy
            // (accounts, folders, themes, hotkeys), and say so in error.log.
            var kept = FilePath + ".bad";
            try { File.Copy(FilePath, kept, overwrite: true); }
            catch (Exception copy) when (copy is IOException or UnauthorizedAccessException) { kept = "(no copy could be made)"; }
            ErrorLog.Write($"settings.json couldn't be read, so Verti started with default settings. The file as it was: {kept}. {ex.Message}");
        }
        if (File.Exists(FilePath)) return new AppSettings();
        // A new install: the setup shows, in Turkish on a Turkish Windows.
        return new AppSettings { SetupDone = false, Language = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "tr" ? "tr" : "en" };
    }

    /// <summary>A place the page may save: null (none), or a name of 1–100 characters with a real latitude and longitude.</summary>
    public static bool TryParsePlace(JsonElement e, out Place? place)
    {
        place = null;
        if (e.ValueKind == JsonValueKind.Null) return true;
        if (e.ValueKind != JsonValueKind.Object
            || !e.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String || n.GetString()!.Trim() is not { Length: >= 1 and <= 100 } name
            || !e.TryGetProperty("lat", out var la) || la.ValueKind != JsonValueKind.Number || !la.TryGetDouble(out var lat) || lat is < -90 or > 90
            || !e.TryGetProperty("lon", out var lo) || lo.ValueKind != JsonValueKind.Number || !lo.TryGetDouble(out var lon) || lon is < -180 or > 180) return false;
        place = new Place(name, lat, lon);
        return true;
    }

    /// <summary>A birth date the page may save: "" (none), or a real `YYYY-MM-DD` from 1900 to today.</summary>
    public static bool IsBirthDate(string text) => text == ""
        || DateTime.TryParseExact(text, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d)
            && d.Year >= 1900 && d <= DateTime.Today;

    public static void Save(AppSettings settings) => WriteSafely(FilePath, JsonSerializer.Serialize(settings, Options));

    /// <summary>
    /// Writes a whole file so a crash or power cut mid-write leaves the old file, never an empty one: the text goes to
    /// a temporary file first, which then replaces the real one in one step.
    /// </summary>
    public static void WriteSafely(string path, string text)
    {
        var temp = path + ".tmp";
        using (var file = new FileStream(temp, FileMode.Create, FileAccess.Write))
        {
            var bytes = System.Text.Encoding.UTF8.GetBytes(text);
            file.Write(bytes);
            file.Flush(flushToDisk: true); // on the disk before the swap, not only in Windows' cache
        }
        File.Move(temp, path, overwrite: true);
    }
}

/// <summary>A place on Earth by name, for sunrise and sunset.</summary>
public sealed record Place(string Name, double Lat, double Lon);
