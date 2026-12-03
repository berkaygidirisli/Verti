using Microsoft.Win32;

namespace Verti.Services;

/// <summary>
/// Start with Windows, through the per-user Run key. The registry is the only record of it (not settings.json),
/// so it always matches what Windows will do.
/// </summary>
public static class Startup
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Name = "Verti";

    public static bool IsEnabled
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue(Name) is string;
        }
    }

    /// <summary>Points an existing entry at this exe, e.g. after the build output moved.</summary>
    public static void Refresh()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey, writable: true);
        var want = $"\"{Environment.ProcessPath}\"";
        if (key?.GetValue(Name) is string current && current != want) key.SetValue(Name, want);
    }

    public static void Set(bool enabled)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (enabled) key.SetValue(Name, $"\"{Environment.ProcessPath}\"");
        else key.DeleteValue(Name, throwOnMissingValue: false);
    }
}
