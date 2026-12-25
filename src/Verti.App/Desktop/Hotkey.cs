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

    /// <summary>Win + L locks the PC before any hook sees it: the one combination the keyboard hook can't take.</summary>
    public static bool CanHook(uint modifiers, uint key) => !(modifiers == Win && key == 0x4C);
}

/// <summary>
/// The hotkeys Windows refused to register (another program, or Windows itself, holds them): the keyboard hook takes
/// them instead, before that holder sees the key, so Verti's shortcut works as the owner set it. Set and cleared from
/// the UI thread, asked from the hook's.
/// </summary>
internal sealed class HookHotkeys
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<int, (uint Modifiers, uint Key, Action Run)> _keys = new();
    private readonly HashSet<uint> _down = []; // taken keys still held; hook thread only

    public bool Any => !_keys.IsEmpty || _down.Count > 0;
    public void Set(int id, uint modifiers, uint key, Action run) => _keys[id] = (modifiers, key, run);
    public void Clear(int id) => _keys.TryRemove(id, out _);

    /// <summary>
    /// True when this key press or release belongs to a hotkey and goes no further. <paramref name="run"/> is set
    /// once per press (not while the key repeats), and only with exactly the hotkey's modifiers held.
    /// </summary>
    public bool Take(uint vk, bool down, uint held, out Action? run)
    {
        run = null;
        if (!down) return _down.Remove(vk);
        if (_down.Contains(vk)) return true;
        foreach (var h in _keys.Values)
            if (h.Key == vk && h.Modifiers == held)
            {
                _down.Add(vk);
                run = h.Run;
                return true;
            }
        return false;
    }
}
