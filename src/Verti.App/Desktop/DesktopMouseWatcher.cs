using System.Runtime.InteropServices;
using System.Windows.Threading;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// Reports mouse moves, left presses and releases, and wheel turns over Verti's monitor from a low-level mouse hook,
/// so MainWindow can hand them to the dashboard while it sits below the desktop icons. The hook runs on its own
/// thread: Windows silently drops a low-level hook whose thread is too busy to answer (Verti's UI thread at start-up).
/// It only checks the area and leaves the rest to the UI thread.
/// </summary>
internal sealed class DesktopMouseWatcher : IDisposable
{
    private readonly Win32.LowLevelMouseProc _proc; // kept in a field: Windows holds a pointer to it
    private IntPtr _hook;
    private uint _threadId;
    private readonly Dispatcher _dispatcher = Dispatcher.CurrentDispatcher;
    private readonly Action<int, Win32.POINT, int> _onMouse; // message, screen point, wheel delta
    private bool _inside;

    /// <summary>Verti's monitor, in screen pixels. Set from the UI thread, read by the hook thread.</summary>
    public Win32.RECT Area
    {
        get { lock (_proc) return _area; }
        set { lock (_proc) _area = value; }
    }
    private Win32.RECT _area;

    public DesktopMouseWatcher(Win32.RECT area, Action<int, Win32.POINT, int> onMouse)
    {
        _proc = Hook;
        Area = area;
        _onMouse = onMouse;
        new Thread(Run) { IsBackground = true, Name = "Verti mouse hook" }.Start();
    }

    private void Run()
    {
        _threadId = Win32.GetCurrentThreadId();
        _hook = Win32.SetWindowsHookEx(Win32.WH_MOUSE_LL, _proc, Win32.GetModuleHandle(null), 0);
        if (_hook == IntPtr.Zero)
        {
            Services.DebugLog.Write($"mouse hook failed ({Marshal.GetLastWin32Error()})");
            return;
        }
        while (Win32.GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { } // the hook is called from this loop
        Win32.UnhookWindowsHookEx(_hook);
    }

    private IntPtr Hook(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0)
        {
            var info = Marshal.PtrToStructure<Win32.MSLLHOOKSTRUCT>(lParam);
            var msg = (int)wParam;
            var a = Area;
            var inside = info.pt.X >= a.Left && info.pt.X < a.Right && info.pt.Y >= a.Top && info.pt.Y < a.Bottom;
            // A move just outside still goes, so the dashboard learns the pointer left; a press or release always goes,
            // to end a press or the typing in a Verti text field.
            if (msg == Win32.WM_MOUSEMOVE ? inside || _inside : inside || msg is Win32.WM_LBUTTONDOWN or Win32.WM_LBUTTONUP)
            {
                if (msg == Win32.WM_MOUSEMOVE) QueueMove(info.pt);
                else if (msg is Win32.WM_LBUTTONDOWN or Win32.WM_LBUTTONUP or Win32.WM_MOUSEWHEEL or Win32.WM_MOUSEHWHEEL)
                    _dispatcher.BeginInvoke(_onMouse, msg, info.pt, (int)(short)(info.mouseData >> 16));
            }
            if (msg == Win32.WM_MOUSEMOVE) _inside = inside;
        }
        return Win32.CallNextHookEx(_hook, code, wParam, lParam);
    }

    // Moves are passed on at most about 60 times a second, always ending with the latest point: a 1000 Hz mouse would
    // otherwise cost the page two-thirds of a CPU core in messages and hit tests.
    private Win32.POINT _move;
    private int _movePending; // 1 while a move is queued or cooling down

    private Win32.POINT LatestMove
    {
        get { lock (_proc) return _move; }
        set { lock (_proc) _move = value; }
    }

    private void QueueMove(Win32.POINT p)
    {
        LatestMove = p;
        if (Interlocked.Exchange(ref _movePending, 1) == 0) _dispatcher.BeginInvoke(SendMove);
    }

    private async void SendMove() // UI thread
    {
        var sent = LatestMove;
        try
        {
            _onMouse(Win32.WM_MOUSEMOVE, sent, 0);
            await Task.Delay(15);
        }
        catch (Exception ex) { Services.DebugLog.Write($"mouse move: {ex.Message}"); } // async void: nobody else would see it
        finally { Volatile.Write(ref _movePending, 0); } // or one error would end hover and drags for good
        // Moved during the pause: send where it ended up (unless the hook just queued that itself).
        if (!LatestMove.Equals(sent) && Interlocked.Exchange(ref _movePending, 1) == 0) SendMove();
    }

    public void Dispose() => Win32.PostThreadMessage(_threadId, Win32.WM_QUIT, IntPtr.Zero, IntPtr.Zero);
}
