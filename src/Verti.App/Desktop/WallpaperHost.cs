using System.Runtime.InteropServices;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// Puts the Verti window behind the desktop icons, like a live wallpaper.
///
/// STATUS: untested on real hardware. Windows 11 24H2 changed the desktop window
/// layout, so two strategies are tried:
///  1. 24H2+: SHELLDLL_DefView (icons) and a WorkerW are children of Progman.
///     We become a child of Progman, z-ordered just below the icon layer.
///  2. Older builds: a separate top-level WorkerW sits behind the icons; we become its child.
/// If both fail, the caller falls back to a bottom-most normal window.
/// </summary>
internal static class WallpaperHost
{
    private const uint SpawnWorkerW = 0x052C; // undocumented Progman message

    public static bool Attach(IntPtr hwnd, Win32.RECT bounds, out string method)
    {
        method = "none";
        var progman = Win32.FindWindow("Progman", null);
        if (progman == IntPtr.Zero) return false;

        // Ask Explorer to create the WorkerW layer behind the icons.
        Win32.SendMessageTimeout(progman, SpawnWorkerW, new IntPtr(0xD), new IntPtr(0x1), Win32.SMTO_NORMAL, 1000, out _);
        Win32.SendMessageTimeout(progman, SpawnWorkerW, IntPtr.Zero, IntPtr.Zero, Win32.SMTO_NORMAL, 1000, out _);

        // Strategy 1: Windows 11 24H2 and later.
        var defView = Win32.FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
        var childWorker = Win32.FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
        if (defView != IntPtr.Zero && childWorker != IntPtr.Zero)
        {
            var r = ToClient(progman, bounds);
            SetChildStyle(hwnd, true);
            Reparent(hwnd, progman, r, defView);
            // insertAfter = defView puts us directly below the icons, above the static wallpaper.
            Win32.SetWindowPos(hwnd, defView, r.Left, r.Top, r.Width, r.Height, Win32.SWP_NOACTIVATE | Win32.SWP_SHOWWINDOW);
            method = "progman child (24H2+)";
            return true;
        }

        // Strategy 2: older builds, a top-level WorkerW after the one hosting the icons.
        IntPtr worker = IntPtr.Zero;
        Win32.EnumWindows((top, _) =>
        {
            if (Win32.FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero)
                worker = Win32.FindWindowEx(IntPtr.Zero, top, "WorkerW", null);
            return true;
        }, IntPtr.Zero);

        if (worker == IntPtr.Zero) return false;

        var rect = ToClient(worker, bounds);
        SetChildStyle(hwnd, true);
        Reparent(hwnd, worker, rect, null);
        Win32.SetWindowPos(hwnd, IntPtr.Zero, rect.Left, rect.Top, rect.Width, rect.Height,
            Win32.SWP_NOZORDER | Win32.SWP_NOACTIVATE | Win32.SWP_SHOWWINDOW);
        method = "workerw child (classic)";
        return true;
    }

    /// <summary>Explorer's desktop is up: some top-level window (Progman or a WorkerW) holds the icon layer.</summary>
    public static bool DesktopReady()
    {
        var ready = false;
        Win32.EnumWindows((top, _) =>
        {
            ready = Win32.FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero;
            return !ready;
        }, IntPtr.Zero);
        return ready;
    }

    private static (IntPtr Hwnd, Win32.RECT Client, IntPtr? InsertAfter)? _reparenting;

    /// <summary>
    /// SetParent hides the window, moves it and shows it again (it fails if the hide is skipped), and it keeps the
    /// position relative to the old parent. Either can show as a one-frame blink. <see cref="OnWindowPosChanging"/>
    /// puts the final position and z-order (null = leave it) into SetParent's own move.
    /// </summary>
    private static void Reparent(IntPtr hwnd, IntPtr parent, Win32.RECT client, IntPtr? insertAfter)
    {
        _reparenting = (hwnd, client, insertAfter);
        try
        {
            // Start right after the screen was composed: the hide-move-show takes about a millisecond, so it is
            // done before the next frame and the hidden moment never reaches the screen.
            Win32.DwmFlush();
            Win32.SetParent(hwnd, parent);
        }
        finally { _reparenting = null; }
    }

    /// <summary>Call from the window's WndProc on WM_WINDOWPOSCHANGING.</summary>
    public static void OnWindowPosChanging(IntPtr hwnd, IntPtr lParam)
    {
        if (_reparenting is not { } r || r.Hwnd != hwnd) return;
        var pos = Marshal.PtrToStructure<Win32.WINDOWPOS>(lParam);
        // Only the move itself, which comes after the new parent is set, is in the new parent's coordinates.
        if ((pos.flags & Win32.SWP_NOMOVE) == 0)
        {
            pos.x = r.Client.Left;
            pos.y = r.Client.Top;
        }
        if ((pos.flags & Win32.SWP_NOMOVE) == 0 && r.InsertAfter is { } after)
        {
            pos.hwndInsertAfter = after;
            pos.flags &= ~Win32.SWP_NOZORDER;
        }
        Marshal.StructureToPtr(pos, lParam, false);
    }

    /// <summary>
    /// Back to a normal top-level window: always on top for layout mode, else, for using the widgets, a window
    /// just above the desktop, so other apps' windows stay in front of it (the caller keeps it there).
    /// </summary>
    public static void Detach(IntPtr hwnd, Win32.RECT bounds, bool topmost)
    {
        if (topmost)
        {
            if (Win32.GetParent(hwnd) != IntPtr.Zero) Reparent(hwnd, IntPtr.Zero, bounds, Win32.HWND_TOPMOST);
            SetChildStyle(hwnd, false);
            PlaceOnScreen(hwnd, bounds, bottom: false);
            return;
        }

        // insertAfter = the window right above the desktop (Progman) puts us between it and the desktop.
        // Our own windows (e.g. the IME window Verti owns) are skipped: placing Verti after a window it owns
        // makes Windows move them as a group, which lifted Verti above other apps. If we reach Verti itself,
        // it is already just above the desktop and stays where it is.
        var progman = Win32.FindWindow("Progman", null);
        var above = progman == IntPtr.Zero ? IntPtr.Zero : Win32.GetWindow(progman, Win32.GW_HWNDPREV);
        while (above != IntPtr.Zero && above != hwnd && IsOurs(above)) above = Win32.GetWindow(above, Win32.GW_HWNDPREV);
        var insertAfter = above == IntPtr.Zero ? Win32.HWND_NOTOPMOST : above;
        if (Win32.GetParent(hwnd) != IntPtr.Zero) Reparent(hwnd, IntPtr.Zero, bounds, insertAfter);
        SetChildStyle(hwnd, false);
        var flags = Win32.SWP_SHOWWINDOW | Win32.SWP_NOACTIVATE | (above == hwnd ? Win32.SWP_NOZORDER : 0);
        Win32.SetWindowPos(hwnd, insertAfter,
            bounds.Left, bounds.Top, bounds.Width, bounds.Height, flags);
    }

    private static bool IsOurs(IntPtr hwnd)
    {
        Win32.GetWindowThreadProcessId(hwnd, out var pid);
        return pid == Environment.ProcessId;
    }

    /// <summary>
    /// True when a click at this point landed on empty desktop: the icon list view is under it and no icon is
    /// selected (Explorer selects an icon on click and clears the selection on a click in empty space).
    /// </summary>
    public static bool IsEmptyDesktopAt(Win32.POINT p)
    {
        var hwnd = Win32.WindowFromPoint(p);
        Services.DebugLog.Write($"click {p.X},{p.Y} class={ClassOf(hwnd)} parent={ClassOf(Win32.GetParent(hwnd))} selected={Win32.SendMessage(hwnd, Win32.LVM_GETSELECTEDCOUNT, IntPtr.Zero, IntPtr.Zero)}");
        return ClassOf(hwnd) == "SysListView32"
            && ClassOf(Win32.GetParent(hwnd)) == "SHELLDLL_DefView"
            && Win32.SendMessage(hwnd, Win32.LVM_GETSELECTEDCOUNT, IntPtr.Zero, IntPtr.Zero) == IntPtr.Zero;
    }

    /// <summary>True when the desktop's icon layer is under the point, i.e. no window covers the wallpaper there.</summary>
    public static bool IsDesktopAt(Win32.POINT p)
    {
        var hwnd = Win32.WindowFromPoint(p);
        return ClassOf(hwnd) == "SysListView32" && ClassOf(Win32.GetParent(hwnd)) == "SHELLDLL_DefView";
    }

    /// <summary>A real left click at the point. Windows activates the window under it, as for a user click.</summary>
    public static void ClickAt(Win32.POINT p)
    {
        Win32.SetCursorPos(p.X, p.Y);
        var inputs = new[]
        {
            new Win32.INPUT { type = Win32.INPUT_MOUSE, dwFlags = Win32.MOUSEEVENTF_LEFTDOWN, extraInfo = DesktopClickWatcher.ReplayTag },
            new Win32.INPUT { type = Win32.INPUT_MOUSE, dwFlags = Win32.MOUSEEVENTF_LEFTUP, extraInfo = DesktopClickWatcher.ReplayTag },
        };
        Win32.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<Win32.INPUT>());
    }

    /// <summary>Replays a mouse wheel turn (delta as in WM_MOUSEWHEEL) at the cursor.</summary>
    public static void WheelAt(Win32.POINT p, int delta)
    {
        Win32.SetCursorPos(p.X, p.Y);
        var inputs = new[] { new Win32.INPUT { type = Win32.INPUT_MOUSE, dwFlags = Win32.MOUSEEVENTF_WHEEL, mouseData = unchecked((uint)delta), extraInfo = DesktopClickWatcher.ReplayTag } };
        Win32.SendInput(1, inputs, Marshal.SizeOf<Win32.INPUT>());
    }

    private static string ClassOf(IntPtr hwnd)
    {
        var sb = new System.Text.StringBuilder(64);
        Win32.GetClassName(hwnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static void PlaceOnScreen(IntPtr hwnd, Win32.RECT b, bool bottom)
    {
        var flags = Win32.SWP_SHOWWINDOW | (bottom ? Win32.SWP_NOACTIVATE : 0);
        Win32.SetWindowPos(hwnd, bottom ? Win32.HWND_BOTTOM : Win32.HWND_TOPMOST, b.Left, b.Top, b.Width, b.Height, flags);
    }

    private static Win32.RECT ToClient(IntPtr parent, Win32.RECT screen)
    {
        var r = screen;
        Win32.MapWindowPoints(IntPtr.Zero, parent, ref r, 2);
        return r;
    }

    private static void SetChildStyle(IntPtr hwnd, bool child)
    {
        long style = Win32.GetWindowLongPtr(hwnd, Win32.GWL_STYLE).ToInt64();
        style = child
            ? (style & ~Win32.WS_POPUP) | Win32.WS_CHILD
            : (style & ~Win32.WS_CHILD) | Win32.WS_POPUP;
        Win32.SetWindowLongPtr(hwnd, Win32.GWL_STYLE, new IntPtr(style));
    }
}
