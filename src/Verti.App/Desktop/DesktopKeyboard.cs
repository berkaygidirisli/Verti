using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Threading;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// Typing into Verti while it stays below the desktop icons. While a Verti text field has focus (<see cref="Active"/>)
/// and the desktop is the active window, a low-level keyboard hook takes the keys and posts them to WebView2's input
/// window: characters as WM_CHAR, made with the real keyboard layout and Shift/AltGr/Caps Lock state, other keys
/// (Backspace, arrows, Enter, Tab, Escape…) as key presses. Ctrl shortcuts go to the page (<c>onCommand</c>), since
/// Chromium can't see Ctrl held for a posted key. Win and Alt shortcuts stay with Windows. The hook runs on its own
/// thread, like <see cref="DesktopMouseWatcher"/>.
/// </summary>
internal sealed class DesktopKeyboard : IDisposable
{
    private static readonly Dictionary<uint, string> Commands = new()
    {
        [0x41] = "selectAll", [0x43] = "copy", [0x58] = "cut", [0x56] = "paste", [0x5A] = "undo", [0x59] = "redo",
    };

    private readonly Win32.LowLevelKeyboardProc _proc; // kept in a field: Windows holds a pointer to it
    private readonly Dispatcher _dispatcher = Dispatcher.CurrentDispatcher;
    private readonly Action<string> _onCommand;
    private readonly HashSet<uint> _charKeys = []; // keys sent as WM_CHAR: their release is swallowed, not posted
    // Accent (dead) key → its combining mark. ' and " are US-International's.
    private static readonly Dictionary<char, char> Marks = new()
    {
        ['`'] = '̀', ['´'] = '́', ['\''] = '́', ['^'] = '̂', ['~'] = '̃', ['¨'] = '̈',
        ['"'] = '̈', ['˘'] = '̆', ['˙'] = '̇', ['°'] = '̊', ['˝'] = '̋', ['ˇ'] = '̌',
        ['¸'] = '̧', ['˛'] = '̨',
    };

    private IntPtr _hook;
    private uint _threadId;
    private char _dead; // the accent key waiting for its character; hook thread only

    /// <summary>A Verti text field has focus. Set from the UI thread.</summary>
    public volatile bool Active;
    /// <summary>WebView2's input window. Set from the UI thread.</summary>
    public IntPtr Target;
    /// <summary>The hotkeys Windows refused: taken here, whichever window is in front.</summary>
    public readonly HookHotkeys Hotkeys = new();

    public DesktopKeyboard(Action<string> onCommand)
    {
        _proc = Hook;
        _onCommand = onCommand;
        new Thread(Run) { IsBackground = true, Name = "Verti keyboard hook" }.Start();
    }

    private void Run()
    {
        _threadId = Win32.GetCurrentThreadId();
        _hook = Win32.SetWindowsHookEx(Win32.WH_KEYBOARD_LL, _proc, Win32.GetModuleHandle(null), 0);
        if (_hook == IntPtr.Zero)
        {
            Services.ErrorLog.Write($"keyboard hook failed ({Marshal.GetLastWin32Error()})");
            return;
        }
        while (Win32.GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { } // the hook is called from this loop
        Win32.UnhookWindowsHookEx(_hook);
    }

    private IntPtr Hook(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0 && Hotkeys.Any && TakeHotkey(wParam, lParam)) return 1;
        if (code < 0 || !Active || Target == IntPtr.Zero || !DesktopInFront()) return Win32.CallNextHookEx(_hook, code, wParam, lParam);
        var k = Marshal.PtrToStructure<Win32.KBDLLHOOKSTRUCT>(lParam);
        var down = (int)wParam is Win32.WM_KEYDOWN or Win32.WM_SYSKEYDOWN;
        var vk = k.vkCode;

        // Modifiers pass, so Windows keeps their state; so do Win and Alt shortcuts (Alt+Tab, Win+D…).
        bool Held(int key) => Win32.GetAsyncKeyState(key) < 0;
        var ctrl = Held(0x11);
        var alt = Held(0x12);
        if (vk is 0xE8 or >= 0x10 and <= 0x12 or >= 0xA0 and <= 0xA5 or 0x5B or 0x5C or 0x14 || Held(0x5B) || Held(0x5C) || alt && !ctrl
            || StaysWithWindows(vk, ctrl))
            return Win32.CallNextHookEx(_hook, code, wParam, lParam);

        if (ctrl && !alt) // Ctrl alone (Ctrl + Alt is AltGr, which makes characters)
        {
            if (down && Commands.TryGetValue(vk, out var command)) _dispatcher.BeginInvoke(_onCommand, command);
            return 1;
        }

        var keyLParam = (IntPtr)(1 | (k.scanCode & 0xFF) << 16 | (k.flags & 1) << 24);
        if (down)
        {
            // VK_PACKET: a character sent as such (touch keyboard, SendInput's Unicode keys); it sits in scanCode.
            var dead = '\0';
            var text = vk == 0xE7 ? ((char)k.scanCode).ToString() : Translate(vk, k.scanCode, out dead);
            if (dead != '\0') // an accent key (^ on Turkish Q): it waits for the next character
            {
                _charKeys.Add(vk);
                _dead = dead;
                return 1;
            }
            if (_dead != '\0' && text.Length > 0 && !char.IsControl(text[0])) text = Compose(_dead, text);
            _dead = '\0';
            if (text.Length > 0 && !char.IsControl(text[0]))
            {
                _charKeys.Add(vk);
                foreach (var c in text) Win32.PostMessage(Target, Win32.WM_CHAR, c, keyLParam);
            }
            else Win32.PostMessage(Target, Win32.WM_KEYDOWN, (IntPtr)vk, keyLParam);
        }
        else if (!_charKeys.Remove(vk))
            Win32.PostMessage(Target, Win32.WM_KEYUP, (IntPtr)vk, keyLParam | unchecked((IntPtr)0xC0000000));
        return 1; // the desktop doesn't get it (it would select icons by name)
    }

    private bool TakeHotkey(IntPtr wParam, IntPtr lParam)
    {
        var k = Marshal.PtrToStructure<Win32.KBDLLHOOKSTRUCT>(lParam);
        static bool Held(int key) => Win32.GetAsyncKeyState(key) < 0;
        var held = (Held(0x12) ? Hotkey.Alt : 0) | (Held(0x11) ? Hotkey.Ctrl : 0) | (Held(0x10) ? Hotkey.Shift : 0)
            | (Held(0x5B) || Held(0x5C) ? Hotkey.Win : 0);
        if (!Hotkeys.Take(k.vkCode, (int)wParam is Win32.WM_KEYDOWN or Win32.WM_SYSKEYDOWN, held, out var run)) return false;
        if (run is null) return true;
        // Windows never saw the key, so to it Win went down and up alone, which opens Start: a key that means
        // nothing (0xE8, unassigned) in between says otherwise.
        if ((held & Hotkey.Win) != 0)
        {
            Win32.keybd_event(0xE8, 0, 0, IntPtr.Zero);
            Win32.keybd_event(0xE8, 0, Win32.KEYEVENTF_KEYUP, IntPtr.Zero);
        }
        _dispatcher.BeginInvoke(run);
        return true;
    }

    /// <summary>
    /// Keys a text field has no use for and Windows (or another program) does: PrintScreen, Num Lock and Scroll Lock,
    /// Sleep, the browser, volume, media and app keys, and with Ctrl held Escape (Ctrl + Esc opens Start,
    /// Ctrl + Shift + Esc Task Manager). The other Ctrl shortcuts are still kept from the desktop, which would act on
    /// them (Ctrl + D deletes the selected icon, Ctrl + Shift + N makes a folder).
    /// </summary>
    internal static bool StaysWithWindows(uint vk, bool ctrl) =>
        vk is 0x2C or 0x90 or 0x91 or 0x5F or >= 0xA6 and <= 0xB7 || ctrl && vk == 0x1B;

    /// <summary>
    /// An accent key's character with the next one, as Windows would: ^ then a → â, ^ then space → ^, ^ then x → ^x.
    /// Composed here because the hook leaves Windows' own dead-key state alone (flag 4 in <see cref="Translate"/>).
    /// </summary>
    internal static string Compose(char dead, string text)
    {
        if (text == " ") return dead.ToString();
        if (Marks.TryGetValue(dead, out var mark))
        {
            var composed = (text[0] + mark.ToString()).Normalize(NormalizationForm.FormC);
            if (composed.Length == 1) return composed + text[1..];
        }
        return dead + text;
    }

    /// <summary>
    /// The characters this key makes now, in the active window's keyboard layout ("" for a non-character key).
    /// An accent (dead) key gives "" and its own character in <paramref name="dead"/>.
    /// </summary>
    private static string Translate(uint vk, uint scanCode, out char dead)
    {
        dead = '\0';
        var state = new byte[256];
        foreach (var key in new[] { 0x10, 0x11, 0x12, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5 })
            if (Win32.GetAsyncKeyState(key) < 0) state[key] = 0x80;
        if ((Win32.GetKeyState(0x14) & 1) != 0) state[0x14] = 1; // Caps Lock on
        var layout = Win32.GetKeyboardLayout(Win32.GetWindowThreadProcessId(Win32.GetForegroundWindow(), out _));
        var buffer = new StringBuilder(8);
        // Flag 4: leave the keyboard state alone, so dead keys still work in other apps.
        var n = Win32.ToUnicodeEx(vk, scanCode, state, buffer, buffer.Capacity, 4, layout);
        if (n < 0 && buffer.Length > 0) dead = buffer[0];
        return n > 0 ? buffer.ToString(0, n) : "";
    }

    /// <summary>The desktop (no app window) is the active window: where keys go after a click on Verti.</summary>
    private static bool DesktopInFront()
    {
        var name = new StringBuilder(32);
        Win32.GetClassName(Win32.GetForegroundWindow(), name, name.Capacity);
        return name.ToString() is "Progman" or "WorkerW";
    }

    public void Dispose() => Win32.PostThreadMessage(_threadId, Win32.WM_QUIT, IntPtr.Zero, IntPtr.Zero);
}
