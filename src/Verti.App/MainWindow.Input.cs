using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Verti.Desktop;
using Verti.Native;
using Verti.Services;

namespace Verti;

/// <summary>The window as wallpaper: the mouse, wheel, touchpad and keys over Verti handed to WebView2.</summary>
public partial class MainWindow
{
    /// <summary>
    /// The mouse over Verti while it is wallpaper: Verti stays below the desktop icons and gets the mouse posted to
    /// WebView2's input window, wherever no icon or window covers it. Keys reach a focused text field through
    /// <see cref="DesktopKeyboard"/>; any press that doesn't go to Verti ends the typing (blurField).
    /// </summary>
    private void OnDesktopMouse(int msg, Win32.POINT p, int wheel)
    {
        if (_editMode) return;
        var over = p.X >= _monitor.Left && p.X < _monitor.Right && p.Y >= _monitor.Top && p.Y < _monitor.Bottom && WallpaperHost.IsDesktopAt(p);
        switch (msg)
        {
            case Win32.WM_MOUSEMOVE when over:
                Forward(msg, p, _pressing ? Win32.MK_LBUTTON : 0);
                // Windows ends Chromium's own hover at once (the cursor is really over the icon layer), so the page
                // gets the position and marks what is under it (.hovered, app.js).
                Win32.ScreenToClient(_hwnd, ref p);
                Post("pointer", new { x = p.X, y = p.Y });
                _hovering = true;
                break;
            case Win32.WM_MOUSEMOVE when _hovering:
                EndHover();
                break;
            case Win32.WM_LBUTTONDOWN when over:
                _press = PressAsync(p);
                break;
            case Win32.WM_LBUTTONDOWN when !OursAt(p): // not Verti's own popups, like a dropdown's list
                EndTyping();
                break;
            case Win32.WM_LBUTTONUP when _press is { } press:
                _press = null;
                ReleaseAsync(press, p);
                break;
            case Win32.WM_MOUSEWHEEL or Win32.WM_MOUSEHWHEEL when over:
                // A posted wheel is lost: Chromium re-routes it to the window under the cursor, the icon layer.
                // The page scrolls whatever is under the point (or turns the page) instead.
                Win32.ScreenToClient(_hwnd, ref p);
                Post("wheel", new { x = p.X, y = p.Y, delta = wheel, horizontal = msg == Win32.WM_MOUSEHWHEEL });
                break;
        }
    }

    /// <summary>A touchpad's two-finger scroll (<see cref="TouchpadScroll"/>): a wheel turn where the pointer is.</summary>
    private void OnTouchpadScroll(int delta, bool horizontal)
    {
        if (Win32.GetCursorPos(out var p)) OnDesktopMouse(horizontal ? Win32.WM_MOUSEHWHEEL : Win32.WM_MOUSEWHEEL, p, delta);
    }

    private void EndHover()
    {
        if (!_hovering) return;
        Win32.PostMessage(InputWindow(), Win32.WM_MOUSELEAVE, IntPtr.Zero, IntPtr.Zero);
        Post("pointer", null);
        _hovering = false;
    }

    /// <summary>
    /// Forwards a press unless it selected an icon (Explorer handles the click first: selects, or clears the selection)
    /// or missed everything clickable on the page. A forwarded press takes the mouse from Explorer, which would end the
    /// selection box a held press draws.
    /// </summary>
    private async Task<bool> PressAsync(Win32.POINT p)
    {
        await Task.Delay(60);
        if (_editMode) return false;
        if (!WallpaperHost.IsEmptyDesktopAt(p))
        {
            EndTyping(); // an icon was clicked
            return false;
        }
        if (!await ClickableAt(p))
        {
            EndTyping();
            Post("blurField", new { }); // as a click on the empty page would
            return false;
        }
        if (_editMode) return false;
        Forward(Win32.WM_LBUTTONDOWN, p, Win32.MK_LBUTTON);
        _pressing = true;
        return true;
    }

    /// <summary>Asks the page (app.js, vertiClickable) whether a button, field or the like is at this screen point.</summary>
    private async Task<bool> ClickableAt(Win32.POINT p)
    {
        Win32.ScreenToClient(_hwnd, ref p);
        try { return await Web.ExecuteScriptAsync($"window.vertiClickable?.({p.X}, {p.Y}) ?? true") == "true"; }
        catch (Exception ex) when (ex is InvalidOperationException or COMException) { return false; } // WebView2 is gone
    }

        private async void ReleaseAsync(Task<bool> press, Win32.POINT p)
    {
        if (!await press) return;
        _pressing = false;
        Forward(Win32.WM_LBUTTONUP, p, 0);
    }

    /// <summary>Posts a mouse message to WebView2's input window, at a point given on screen.</summary>
    private void Forward(int msg, Win32.POINT p, int wParam)
    {
        var target = InputWindow();
        if (target == IntPtr.Zero) return;
        Win32.ScreenToClient(target, ref p);
        Win32.PostMessage(target, msg, wParam, (p.Y & 0xFFFF) << 16 | p.X & 0xFFFF);
    }

    private bool OursAt(Win32.POINT p)
    {
        Win32.GetWindowThreadProcessId(Win32.WindowFromPoint(p), out var pid);
        return pid == Environment.ProcessId || pid == Web.CoreWebView2?.BrowserProcessId;
    }

    private void EndTyping()
    {
        if (_keyboard is not { Active: true }) return;
        _keyboard.Active = false;
        Post("blurField", new { });
    }

    /// <summary>A Ctrl shortcut typed into a Verti text field; the page carries it out (paste brings the clipboard's text).</summary>
    private void OnKeyCommand(string name)
    {
        string? text = null;
        if (name == "paste")
        {
            try { text = Clipboard.ContainsText() ? Clipboard.GetText() : null; } catch (Exception ex) { DebugLog.Write($"clipboard: {ex.Message}"); }
            if (text is null) return;
        }
        Post("keyCommand", new { name, text });
    }

    /// <summary>WebView2's input window (Chromium's), found again when WebView2 makes a new one.</summary>
    private IntPtr InputWindow()
    {
        if (!Win32.IsWindow(_input)) _input = WallpaperHost.FindChild(_hwnd, "Chrome_RenderWidgetHostHWND");
        return _input;
    }
}
