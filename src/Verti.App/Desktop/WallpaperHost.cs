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
            SetChildStyle(hwnd, true);
            Win32.SetParent(hwnd, progman);
            var r = ToClient(progman, bounds);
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

        SetChildStyle(hwnd, true);
        Win32.SetParent(hwnd, worker);
        var rect = ToClient(worker, bounds);
        Win32.SetWindowPos(hwnd, IntPtr.Zero, rect.Left, rect.Top, rect.Width, rect.Height,
            Win32.SWP_NOZORDER | Win32.SWP_NOACTIVATE | Win32.SWP_SHOWWINDOW);
        method = "workerw child (classic)";
        return true;
    }

    /// <summary>Back to a normal top-level window, on top, for edit mode.</summary>
    public static void Detach(IntPtr hwnd, Win32.RECT bounds)
    {
        Win32.SetParent(hwnd, IntPtr.Zero);
        SetChildStyle(hwnd, false);
        PlaceOnScreen(hwnd, bounds, bottom: false);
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
