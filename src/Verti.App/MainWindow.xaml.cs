using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Verti.Desktop;
using Verti.Native;
using Verti.Services;

namespace Verti;

/// <summary>
/// Hosts the web dashboard. Three states:
///  - Wallpaper: attached behind the desktop icons.
///  - In use: a click on empty desktop over Verti lifts it into a normal window and replays the click,
///    so widgets can be clicked and typed in. When another window takes focus, it goes back to wallpaper.
///  - Layout mode (Win + Shift + D): a topmost window for moving, resizing, hiding and showing cards.
/// </summary>
public partial class MainWindow : Window
{
    private const int HotkeyEditMode = 1;
    private const uint VkD = 0x44;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly AppSettings _settings;
    private readonly SystemStatsService _stats = new();
    private readonly EventStore _events = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly TodoStore _todos = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly PlanStore _plans = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly GoogleSync _google;
    private readonly MediaService _media;
    private readonly YouTubeLibrary _youtube;
    private readonly DispatcherTimer _statsTimer = new() { Interval = TimeSpan.FromSeconds(2) };
    private readonly HomeServerService _server = new();
    private readonly DispatcherTimer _serverTimer = new() { Interval = TimeSpan.FromSeconds(5) };

    private IntPtr _hwnd;
    private Win32.RECT _monitor;
    private string _layoutPath = "";
    private bool _editMode;
    private bool _inUse;
    private DesktopClickWatcher? _clicks;
    private TrayIcon? _tray;
    private string _attachMethod = "none";
    // The attach strategy is shown in the edit banner in debug builds only.
#if DEBUG
    private string? AttachForUi => _attachMethod;
#else
    private string? AttachForUi => null;
#endif

    public MainWindow(AppSettings settings)
    {
        _settings = settings;
        // Start in the theme's background, so launch shows no other color: the window, WebView2's own surface
        // (the variable applies from its very first frame) and, through the injected script below, the page.
        var bg = settings.Theme == "ember" ? "1C1C1C" : "F4EFE4";
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF" + bg);
        InitializeComponent();
        Background = new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#" + bg));
        _google = new GoogleSync(settings, _events, _todos,
            onState: () => Post("google", _google!.State()),
            onData: () => { Post("todos", new { items = _todos.All() }); Post("eventsChanged", new { }); });
        _media = new MediaService(state => Post("media", state));
        _youtube = new YouTubeLibrary(settings, state => Post("youtube", state));

        Web.DefaultBackgroundColor = settings.Theme == "ember"
            ? System.Drawing.Color.FromArgb(0x1C, 0x1C, 0x1C)
            : System.Drawing.Color.FromArgb(0xF4, 0xEF, 0xE4);

        SourceInitialized += OnSourceInitialized;
        Loaded += async (_, _) => await InitWebViewAsync();
        Closed += OnClosed;
        Deactivated += OnDeactivated;
        _statsTimer.Tick += (_, _) => Post("stats", _stats.Sample());
        _serverTimer.Tick += (_, _) => { if (_settings.ServerAddress.Length > 0) PollServer(); };
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        _hwnd = new WindowInteropHelper(this).Handle;
        HwndSource.FromHwnd(_hwnd)!.AddHook(WndProc);

        if (!Win32.RegisterHotKey(_hwnd, HotkeyEditMode, Win32.MOD_WIN | Win32.MOD_SHIFT | Win32.MOD_NOREPEAT, VkD))
            System.Diagnostics.Debug.WriteLine("Verti: could not register Win+Shift+D (already in use?)");

        var monitor = MonitorService.Pick(_settings.MonitorDevice);
        _monitor = monitor.Bounds;
        // One pixel short of the monitor: a focused window covering a whole monitor counts as fullscreen, and
        // Windows then drops that monitor's taskbar behind it. The missing row is under the taskbar anyway.
        _monitor.Bottom -= 1;
        _layoutPath = LayoutStore.PathFor(monitor.Device, _monitor.Height > _monitor.Width);
        EnterWallpaperMode();
        _clicks = new DesktopClickWatcher(OnDesktopClick, OnDesktopWheel);
        _tray = new TrayIcon(ToggleLayoutMode, OpenSettings, () => Application.Current.Shutdown());
    }

    private async Task InitWebViewAsync()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(AppPaths.DataDir, "WebView2"));
        await Web.EnsureCoreWebView2Async(env);

        var core = Web.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping(
            "verti.local",
            Path.Combine(AppContext.BaseDirectory, "wwwroot"),
            CoreWebView2HostResourceAccessKind.Allow);

#if DEBUG
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.AreDefaultContextMenusEnabled = true;
#else
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
#endif

        core.WebMessageReceived += OnWebMessage;
        core.AddWebResourceRequestedFilter(PhotoLibrary.Origin + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnPhotoRequested;
        // The page applies this before it shows anything (app.js), instead of waiting for the settings message.
        await core.AddScriptToExecuteOnDocumentCreatedAsync($"window.vertiTheme = {JsonSerializer.Serialize(_settings.Theme)};");
        core.Navigate("https://verti.local/index.html");
        UpdateMemoryLevel();
        _statsTimer.Start();
        _serverTimer.Start();
        await _media.StartAsync();
    }

    // ---------- Modes ----------

    private void EnterWallpaperMode()
    {
        _editMode = false;
        _inUse = false;
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal; // e.g. after Win + D
        if (!WallpaperHost.Attach(_hwnd, _monitor, out _attachMethod))
        {
            // Fallback: a normal window kept at the bottom of the z-order on the chosen monitor.
            WallpaperHost.PlaceOnScreen(_hwnd, _monitor, bottom: true);
            _attachMethod = "bottom-window fallback";
        }
        Post("mode", new { edit = false, attach = AttachForUi });
        UpdateMemoryLevel();
    }

    private void EnterEditMode()
    {
        _editMode = true;
        _inUse = false;
        WallpaperHost.Detach(_hwnd, _monitor, topmost: true);
        Activate();
        Post("mode", new { edit = true, attach = AttachForUi });
        UpdateMemoryLevel();
    }

    /// <summary>Out of the wallpaper into a normal window, to click and type in the widgets.</summary>
    private void EnterUseMode()
    {
        WallpaperHost.Detach(_hwnd, _monitor, topmost: false);
        _inUse = true; // from here on, WndProc keeps it from rising above other windows
        UpdateMemoryLevel();
        Activate();
    }

    /// <summary>
    /// As wallpaper, WebView2 is told to keep its memory low (it trims caches; pages keep running); while the widgets
    /// are in use or being arranged it works normally, so they respond at full speed.
    /// </summary>
    private void UpdateMemoryLevel()
    {
        if (Web.CoreWebView2 is not { } core) return;
        core.MemoryUsageTargetLevel = _inUse || _editMode ? CoreWebView2MemoryUsageTargetLevel.Normal : CoreWebView2MemoryUsageTargetLevel.Low;
    }

    private void ToggleLayoutMode()
    {
        if (_editMode) EnterWallpaperMode();
        else EnterEditMode();
    }

    private void OpenSettings()
    {
        if (!_editMode && !_inUse) EnterUseMode();
        Post("openSettings", new { });
    }

    /// <summary>A click landed on empty desktop over Verti: lift it out of the wallpaper and replay the click on it.</summary>
    private async void OnDesktopClick(Win32.POINT p)
    {
        if (_editMode || _inUse || p.X < _monitor.Left || p.X >= _monitor.Right || p.Y < _monitor.Top || p.Y >= _monitor.Bottom) return;
        await Task.Delay(60); // let Explorer finish the click first: it selects an icon, or clears the selection
        if (_editMode || _inUse || !WallpaperHost.IsEmptyDesktopAt(p)) return;
        EnterUseMode();
        WallpaperHost.ClickAt(p); // activates Verti if EnterUseMode couldn't, like a user click would
        DebugLog.Write("lifted and replayed click");
    }

    /// <summary>The wheel turned over empty desktop on Verti: lift it and replay the turn, so lists scroll without a click first.</summary>
    private void OnDesktopWheel(Win32.POINT p, int delta)
    {
        if (_editMode || _inUse || p.X < _monitor.Left || p.X >= _monitor.Right || p.Y < _monitor.Top || p.Y >= _monitor.Bottom) return;
        if (!WallpaperHost.IsDesktopAt(p)) return;
        EnterUseMode();
        WallpaperHost.WheelAt(p, delta);
    }

    /// <summary>Back to the wallpaper once focus moves to another app (not to Verti's own popups, like a date picker).</summary>
    private async void OnDeactivated(object? sender, EventArgs e)
    {
        if (!_inUse) return;
        await Task.Delay(150);
        DebugLog.Write($"deactivated; active={IsActive} foreground={ForegroundProcess()}");
        if (!_inUse || IsActive || IsOursForeground()) return;
        EnterWallpaperMode();
    }

    private static string ForegroundProcess()
    {
        Win32.GetWindowThreadProcessId(Win32.GetForegroundWindow(), out var pid);
        try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return pid.ToString(); }
    }

    private bool IsOursForeground()
    {
        Win32.GetWindowThreadProcessId(Win32.GetForegroundWindow(), out var pid);
        return pid == Environment.ProcessId || pid == Web.CoreWebView2?.BrowserProcessId;
    }

    // ---------- Messaging with the web UI ----------

    // Start with Windows lives in the registry, not settings.json.
    /// <summary>Sends the URLs of the photo folders' pictures.</summary>
    private async void SendPhotos()
    {
        var folders = _settings.PhotoFolders.ToList();
        var items = await Task.Run(() => PhotoLibrary.List(folders));
        if (folders.SequenceEqual(_settings.PhotoFolders)) Post("photos", new { folders, items });
    }

    /// <summary>Answers https://photos.verti.local/… with the image file, if it is one inside a photo folder.</summary>
    private void OnPhotoRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var env = Web.CoreWebView2.Environment;
        if (PhotoLibrary.Resolve(e.Request.Uri, _settings.PhotoFolders) is not { } photo)
        {
            e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
            return;
        }
        try
        {
            var stream = new FileStream(photo.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 64 * 1024, FileOptions.SequentialScan);
            e.Response = env.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {photo.Type}");
        }
        catch (IOException) { e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", ""); }
        catch (UnauthorizedAccessException) { e.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", ""); }
    }

    /// <summary>Sends the home server's status; nothing while no address is set and nothing was shown.</summary>
    private async void PollServer()
    {
        var address = _settings.ServerAddress;
        var status = await _server.Sample(address);
        if (address != _settings.ServerAddress) return; // changed while this poll ran; the new one is on its way
        if (status is null && address.Length > 0) return; // a poll was still running
        Post("server", status);
    }

    private object SettingsMessage() => new
    {
        _settings.Theme, _settings.Animations, _settings.UserName, _settings.MonitorDevice, _settings.ServerAddress, _settings.PhotoFolders,
        serverPassword = _server.HasPassword, // whether one is saved; the password itself never goes to the UI
        startWithWindows = Startup.IsEnabled,
    };

    private void Post(string type, object? payload)
    {
        if (Web.CoreWebView2 is null) return;
        Web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type, data = payload }, Json));
    }

    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        root.TryGetProperty("data", out var data);

        switch (type)
        {
            case "ready":
                Post("settings", SettingsMessage());
                Post("mode", new { edit = _editMode, attach = AttachForUi });
                Post("stats", _stats.Sample());
                Post("layout", new { items = LayoutStore.Load(_layoutPath) });
                Post("google", _google.State());
                _google.SyncNow();
                _media.Refresh();
                PollServer();
                break;

            case "mediaControl" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("action", out var action) && action.ValueKind == JsonValueKind.String)
                    _media.Control(action.GetString()!);
                break;

            case "mediaVolume" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("level", out var level) && level.ValueKind == JsonValueKind.Number && level.TryGetSingle(out var v) && float.IsFinite(v))
                    _media.SetVolume(v); // clamped to 0..1 there
                break;

            case "googleAddAccount":
                _google.AddAccount();
                break;

            case "googleCancelSignIn":
                _google.CancelSignIn();
                break;

            case "googleUseAccount" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("key", out var useKey) && useKey.ValueKind == JsonValueKind.String) _google.Use(useKey.GetString()!);
                break;

            case "googleSignOut" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("key", out var outKey) && outKey.ValueKind == JsonValueKind.String) _google.SignOut(outKey.GetString()!);
                break;

            case "getGoogle":
                Post("google", _google.State());
                break;

            case "googleSync":
                _google.SyncNow();
                break;

            case "getYoutube":
                _youtube.Refresh();
                break;

            case "youtubeConnect":
                _youtube.Connect();
                break;

            case "youtubeCancelConnect":
                _youtube.CancelConnect();
                break;

            case "saveLayout" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
                    LayoutStore.Save(_layoutPath, items);
                break;

            case "getEvents" when data.ValueKind == JsonValueKind.Object:
                if (EventStore.TryParseRange(data, out var from, out var to))
                    Post("events", new { from, to, items = _events.Range(from, to) });
                break;

            case "saveEvent" when data.ValueKind == JsonValueKind.Object:
                if (EventStore.TryParse(data, out var ev)) { _events.Save(ev); _google.LocalChanged(); }
                else System.Diagnostics.Debug.WriteLine("Verti: rejected an invalid event from the UI");
                break;

            case "getTodos":
                Post("todos", new { items = _todos.All() });
                break;

            case "saveTodo" when data.ValueKind == JsonValueKind.Object:
                if (TodoStore.TryParse(data, out var todo)) { _todos.Save(todo); _google.LocalChanged(); }
                else DebugLog.Write("rejected an invalid to-do from the UI");
                break;

            case "deleteTodo" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var todoId) && todoId.ValueKind == JsonValueKind.String)
                {
                    _todos.Delete(todoId.GetString()!);
                    _google.LocalChanged();
                }
                break;

            case "getPhotos":
                SendPhotos();
                break;

            case "addPhotoFolder":
            {
                var dialog = new Microsoft.Win32.OpenFolderDialog
                {
                    Title = "Add a folder to the photo album",
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
                };
                if (dialog.ShowDialog(this) != true) break;
                if (_settings.PhotoFolders.Contains(dialog.FolderName, StringComparer.OrdinalIgnoreCase)) break;
                _settings.PhotoFolders.Add(dialog.FolderName);
                SettingsStore.Save(_settings);
                Post("settings", SettingsMessage());
                SendPhotos();
                break;
            }

            case "removePhotoFolder" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("folder", out var gone) && gone.ValueKind == JsonValueKind.String
                    && _settings.PhotoFolders.Remove(gone.GetString()!))
                {
                    SettingsStore.Save(_settings);
                    Post("settings", SettingsMessage());
                    SendPhotos();
                }
                break;

            case "getPlans":
                Post("plans", new { items = _plans.All() });
                break;

            case "savePlan" when data.ValueKind == JsonValueKind.Object:
                if (PlanStore.TryParse(data, out var plan)) _plans.Save(plan);
                else DebugLog.Write("rejected an invalid plan from the UI");
                break;

            case "deletePlan" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var planId) && planId.ValueKind == JsonValueKind.String)
                    _plans.Delete(planId.GetString()!);
                break;

            case "deleteEvent" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String)
                {
                    _events.Delete(id.GetString()!);
                    _google.LocalChanged();
                }
                break;

            case "saveSettings" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("theme", out var theme)) _settings.Theme = theme.GetString() ?? _settings.Theme;
                if (data.TryGetProperty("animations", out var anim)) _settings.Animations = anim.GetBoolean();
                if (data.TryGetProperty("userName", out var name)) _settings.UserName = name.GetString() ?? "";
                if (data.TryGetProperty("serverAddress", out var server) && server.ValueKind == JsonValueKind.String && server.GetString()!.Trim() is { Length: <= 200 } address)
                {
                    _settings.ServerAddress = address;
                    PollServer();
                }
                if (data.TryGetProperty("serverPassword", out var pwd) && pwd.ValueKind == JsonValueKind.String && pwd.GetString()! is { Length: <= 200 } password)
                {
                    _server.SetPassword(password);
                    PollServer();
                }
                if (data.TryGetProperty("startWithWindows", out var start) && start.ValueKind is JsonValueKind.True or JsonValueKind.False)
                    Startup.Set(start.GetBoolean());
                SettingsStore.Save(_settings);
                break;

            case "setEditMode" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("edit", out var edit))
                {
                    if (edit.GetBoolean()) EnterEditMode();
                    else EnterWallpaperMode();
                }
                break;

            case "quit":
                Application.Current.Shutdown();
                break;
        }
    }

    // ---------- Win32 ----------

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // In use, Verti takes clicks and keys but stays behind other windows, like the wallpaper it is.
        if (msg == Win32.WM_WINDOWPOSCHANGING) WallpaperHost.OnWindowPosChanging(hwnd, lParam);
        if (msg == Win32.WM_WINDOWPOSCHANGING && _inUse)
        {
            var pos = Marshal.PtrToStructure<Win32.WINDOWPOS>(lParam);
            pos.flags |= Win32.SWP_NOZORDER;
            Marshal.StructureToPtr(pos, lParam, false);
        }
        else if (msg == Win32.WM_HOTKEY && wParam.ToInt32() == HotkeyEditMode)
        {
            ToggleLayoutMode();
            handled = true;
        }
        return IntPtr.Zero;
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _statsTimer.Stop();
        _serverTimer.Stop();
        _clicks?.Dispose();
        _tray?.Dispose();
        _events.Dispose();
        _todos.Dispose();
        _plans.Dispose();
        Win32.UnregisterHotKey(_hwnd, HotkeyEditMode);
    }
}
