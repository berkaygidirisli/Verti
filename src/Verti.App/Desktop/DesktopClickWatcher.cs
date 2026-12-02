using System.Runtime.InteropServices;
using System.Windows.Threading;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// Reports left clicks anywhere on screen through a low-level mouse hook, so a click on the desktop
/// over the wallpaper can be handed to Verti. A click is a press and release within a few pixels
/// (drags, like a desktop selection box, are ignored). Verti's own replayed click carries ReplayTag and
/// is ignored, so it doesn't loop. Mouse wheel turns are reported too. The hook must return fast: the handlers run
/// later on the dispatcher.
/// </summary>
internal sealed class DesktopClickWatcher : IDisposable
{
    public static readonly IntPtr ReplayTag = new(0x56455254); // "VERT"

    private readonly Win32.LowLevelMouseProc _proc; // kept in a field: Windows holds a pointer to it
    private readonly IntPtr _hook;
    private readonly Dispatcher _dispatcher = Dispatcher.CurrentDispatcher;
    private readonly Action<Win32.POINT> _onClick;
    private readonly Action<Win32.POINT, int> _onWheel;
    private Win32.POINT _down;

    public DesktopClickWatcher(Action<Win32.POINT> onClick, Action<Win32.POINT, int> onWheel)
    {
        _onClick = onClick;
        _onWheel = onWheel;
        _proc = Hook;
        _hook = Win32.SetWindowsHookEx(Win32.WH_MOUSE_LL, _proc, Win32.GetModuleHandle(null), 0);
        if (_hook == IntPtr.Zero)
            System.Diagnostics.Debug.WriteLine($"Verti: mouse hook failed ({Marshal.GetLastWin32Error()})");
    }

    private IntPtr Hook(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0)
        {
            var info = Marshal.PtrToStructure<Win32.MSLLHOOKSTRUCT>(lParam);
            if (info.extraInfo != ReplayTag)
            {
                var msg = (int)wParam;
                if (msg == Win32.WM_LBUTTONDOWN)
                    _down = info.pt;
                else if (msg == Win32.WM_LBUTTONUP && Math.Abs(info.pt.X - _down.X) <= 4 && Math.Abs(info.pt.Y - _down.Y) <= 4)
                    _dispatcher.BeginInvoke(_onClick, info.pt);
                else if (msg == Win32.WM_MOUSEWHEEL)
                    _dispatcher.BeginInvoke(_onWheel, info.pt, (int)(short)(info.mouseData >> 16));
            }
        }
        return Win32.CallNextHookEx(_hook, code, wParam, lParam);
    }

    public void Dispose() => Win32.UnhookWindowsHookEx(_hook);
}
