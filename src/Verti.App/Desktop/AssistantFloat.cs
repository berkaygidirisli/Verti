using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// The assistant's panel above other windows. As wallpaper Verti is behind every window, so a request started with
/// the hotkey or the wake word showed nothing when a window covered that screen. This small topmost window sits
/// exactly over the page's own panel and shows the same thing (wwwroot/float.html): the page says what its panel
/// shows and where (<c>assistantPanel</c>), and what is pressed or typed here goes back to the page
/// (<c>assistantPanelAction</c>), which does it with its own buttons. It never takes the focus by itself; a click
/// in it does, so its text field is typed in like any window's. Made on first use, then kept.
/// </summary>
internal sealed class AssistantFloat : Window
{
    private static readonly HashSet<string> Actions = ["close", "undo", "newChat", "typing", "ask"];
    private readonly WebView2 _web = new();
    private readonly Action<string, string?> _onAction;
    private IntPtr _hwnd;
    private bool _ready;
    private string? _panel; // the last panel, as JSON, for when the page is ready
    private Win32.RECT _place;

    public AssistantFloat(Action<string, string?> onAction)
    {
        _onAction = onAction;
        Title = "Verti";
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Topmost = true;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Content = _web;
    }

    /// <summary>
    /// Where the page's panel is on the screen, from its <c>rect</c> (window pixels): null when the panel is closed
    /// or the numbers can't be a panel on this monitor (the page is Verti's own, but nothing is shown on its word alone).
    /// </summary>
    internal static Win32.RECT? Place(JsonElement panel, Win32.RECT monitor)
    {
        if (panel.ValueKind != JsonValueKind.Object || !panel.TryGetProperty("open", out var open) || open.ValueKind != JsonValueKind.True
            || !panel.TryGetProperty("rect", out var rect) || rect.ValueKind != JsonValueKind.Object) return null;
        int? N(string name) => rect.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : null;
        if (N("x") is not { } x || N("y") is not { } y || N("w") is not { } w || N("h") is not { } h) return null;
        if (w < 100 || h < 40 || x < 0 || y < 0 || x + w > monitor.Width || y + h > monitor.Height) return null;
        return new Win32.RECT { Left = monitor.Left + x, Top = monitor.Top + y, Right = monitor.Left + x + w, Bottom = monitor.Top + y + h };
    }

    /// <summary>An action from the float's page, checked: one of the known names, a request of 1 to 1,000 chars.</summary>
    internal static (string Name, string? Text)? ParseAction(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String
            || n.GetString() is not { } name || !Actions.Contains(name)) return null;
        if (name != "ask") return (name, null);
        return data.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String && t.GetString()!.Trim() is { Length: > 0 and <= 1000 } text
            ? (name, text) : null;
    }

    /// <summary>Shows the panel at <paramref name="place"/> (screen pixels) with what the page's panel shows.</summary>
    public async void ShowPanel(Win32.RECT place, string panelJson, CoreWebView2Environment env, string language, double zoom, string background)
    {
        _place = place;
        _panel = panelJson;
        try
        {
            if (_hwnd == IntPtr.Zero) await InitAsync(env, language, background);
            _web.ZoomFactor = zoom;
            if (!_ready) return; // its page shows it once it has loaded (floatReady)
            Put();
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException or IOException)
        {
            Services.ErrorLog.Write($"the assistant's window above other windows failed: {ex.Message}");
        }
    }

    public void HidePanel()
    {
        _panel = null;
        if (_hwnd != IntPtr.Zero && IsVisible) Hide();
    }

    /// <summary>The microphone's level while listening, straight from the host (about 12 a second).</summary>
    public void Level(object payload)
    {
        if (_ready && IsVisible) Post("assistantLevel", JsonSerializer.Serialize(payload));
    }

    private async Task InitAsync(CoreWebView2Environment env, string language, string background)
    {
        // The window has to exist (off screen, tiny) for WebView2 to start in it; it is placed when its page is ready.
        Left = -32000; Top = -32000; Width = 1; Height = 1;
        Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#" + background));
        _hwnd = new WindowInteropHelper(this).EnsureHandle();
        var ex = Win32.GetWindowLongPtr(_hwnd, Win32.GWL_EXSTYLE).ToInt64();
        Win32.SetWindowLongPtr(_hwnd, Win32.GWL_EXSTYLE, new IntPtr(ex | Win32.WS_EX_TOOLWINDOW)); // not in Alt + Tab
        // Windows 11 rounds the corners (and would draw its own border around them: the page has the panel's).
        var round = Win32.DWMWCP_ROUND; var none = Win32.DWMWA_COLOR_NONE;
        Win32.DwmSetWindowAttribute(_hwnd, Win32.DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));
        Win32.DwmSetWindowAttribute(_hwnd, Win32.DWMWA_BORDER_COLOR, ref none, sizeof(int));
        Show();
        _web.DefaultBackgroundColor = System.Drawing.ColorTranslator.FromHtml("#" + background);
        await _web.EnsureCoreWebView2Async(env);
        var core = _web.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping("verti.local", Path.Combine(AppContext.BaseDirectory, "wwwroot"), CoreWebView2HostResourceAccessKind.Allow);
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsReputationCheckingRequired = false;
        core.Settings.IsZoomControlEnabled = false;
        core.WebMessageReceived += OnMessage;
        await core.AddScriptToExecuteOnDocumentCreatedAsync($"window.vertiLang = {JsonSerializer.Serialize(language)};");
        core.Navigate("https://verti.local/float.html");
    }

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!MainWindow.IsOwnPage(e.Source)) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var type = doc.RootElement.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
        doc.RootElement.TryGetProperty("data", out var data);
        if (type == "floatReady")
        {
            _ready = true;
            if (_panel is null) { Hide(); return; } // the panel closed while this loaded
            Put();
        }
        else if (type == "floatAction" && ParseAction(data) is { } action) _onAction(action.Name, action.Text);
    }

    /// <summary>Tells the page what to show, then shows the window over the page's panel, without taking the focus.</summary>
    private void Put()
    {
        if (_panel is null) return;
        Post("panel", _panel);
        if (!IsVisible) Show();
        Win32.SetWindowPos(_hwnd, Win32.HWND_TOPMOST, _place.Left, _place.Top, _place.Width, _place.Height, Win32.SWP_NOACTIVATE);
    }

    private void Post(string type, string dataJson)
    {
        try { _web.CoreWebView2?.PostWebMessageAsJson($"{{\"type\":{JsonSerializer.Serialize(type)},\"data\":{dataJson}}}"); }
        catch (InvalidOperationException) { } // WebView2 is gone
    }
}
