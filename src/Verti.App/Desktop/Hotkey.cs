namespace Verti.Desktop;

/// <summary>The layout-mode hotkey's rules and its readable name ("Win + Shift + D").</summary>
internal static class Hotkey
{
    public const uint Alt = 0x1, Ctrl = 0x2, Shift = 0x4, Win = 0x8;

    /// <summary>At least one modifier, and a letter, digit or F1–F12: keys the UI can capture and Windows can register.</summary>
    public static bool IsValid(uint modifiers, uint key) =>
        modifiers != 0 && (modifiers & ~(Alt | Ctrl | Shift | Win)) == 0
        && key is >= 0x30 and <= 0x39 or >= 0x41 and <= 0x5A or >= 0x70 and <= 0x7B;

    public static string Text(uint modifiers, uint key)
    {
        var parts = new List<string>();
        if ((modifiers & Win) != 0) parts.Add("Win");
        if ((modifiers & Ctrl) != 0) parts.Add("Ctrl");
        if ((modifiers & Alt) != 0) parts.Add("Alt");
        if ((modifiers & Shift) != 0) parts.Add("Shift");
        parts.Add(key >= 0x70 ? $"F{key - 0x6F}" : ((char)key).ToString());
        return string.Join(" + ", parts);
    }
}
