using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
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
///  - Layout mode (a hotkey, Win + Shift + D by default): a topmost window for moving, resizing, hiding and showing cards.
/// </summary>
public partial class MainWindow : Window
{
    private const int HotkeyEditMode = 1;
    private static readonly string[] ThemeTokens = ["bg", "card", "line", "text", "muted", "accent", "on-accent", "track", "soft"];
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
    private string _monitorText = "";
    private (double Lat, double Lon)? _where; // for sunset; null = fixed 07:00 / 19:00
    private bool _night;
    private bool _relaunching;
    private bool _closing; // a normal close (quit, logoff); a destroy without it means Explorer took the window down
    private bool _paused; // a fullscreen app is running: no stats, no server polls, UI animations stop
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
        _night = IsNight();
        var bg = ThemeBackground();
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF" + bg);
        InitializeComponent();
        Background = new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#" + bg));
        _google = new GoogleSync(settings, _events, _todos,
            onState: () => Post("google", _google!.State()),
            onData: () => { Post("todos", new { items = _todos.All() }); Post("eventsChanged", new { }); });
        _media = new MediaService(state => Post("media", state));
        _youtube = new YouTubeLibrary(settings, state => Post("youtube", state));

        Web.DefaultBackgroundColor = System.Drawing.ColorTranslator.FromHtml("#" + bg);

        SourceInitialized += OnSourceInitialized;
        Loaded += async (_, _) => await InitWebViewAsync();
        Closing += (_, _) => _closing = true;
        Closed += OnClosed;
        Deactivated += OnDeactivated;
        _statsTimer.Tick += (_, _) => OnTick();
        _serverTimer.Tick += (_, _) => { if (_settings.ServerAddress.Length > 0 && !_paused) PollServer(); };
    }

    /// <summary>The theme on screen: Ember between sunset and sunrise if that's on.</summary>
    private string EffectiveTheme => _settings.EmberAtNight && _night ? "ember" : _settings.Theme;

    /// <summary>The theme's bg token without '#', for the window and WebView2 before the page draws.</summary>
    private string ThemeBackground() => EffectiveTheme switch
    {
        "ember" => "1C1C1C",
        "custom" when _settings.CustomTheme?.GetValueOrDefault("bg") is { } bg => bg.TrimStart('#'),
        _ => "F4EFE4",
    };

    private (DateTime Rise, DateTime Set) Sun() => SunTimes.For(DateTime.Now, _where);

    private bool IsNight()
    {
        var (rise, set) = Sun();
        return DateTime.Now < rise || DateTime.Now >= set;
    }

    /// <summary>Asks Windows where the PC is (once), for real sunset times.</summary>
    private async void Locate()
    {
        _where ??= await SunTimes.LocateAsync();
        _night = IsNight();
        Post("settings", SettingsMessage());
    }

    /// <summary>Every 2 s: sunset/sunrise, fullscreen pause, PC stats.</summary>
    private void OnTick()
    {
        if (IsNight() != _night)
        {
            _night = !_night;
            Post("settings", SettingsMessage());
        }
        var paused = _settings.PauseWhenFullscreen && Win32.SHQueryUserNotificationState(out var state) == 0 && state is 2 or 3 or 4;
        if (paused != _paused)
        {
            _paused = paused;
            Post("paused", new { active = paused });
        }
        if (!_paused) Post("stats", _stats.Sample());
        ReattachIfLost();
    }

    /// <summary>
    /// Attaches again when the wallpaper lost its place: Explorer restarted and its desktop windows (our parent) are
    /// gone, or it wasn't up yet at start (the bottom-window fallback). Waits until the desktop is back.
    /// </summary>
    private void ReattachIfLost()
    {
        if (_editMode || _inUse) return;
        var parent = Win32.GetParent(_hwnd);
        if (parent != IntPtr.Zero && Win32.IsWindow(parent) || !WallpaperHost.DesktopReady()) return;
        // Explorer going down takes WebView2's window with it, even when ours survives: then only a fresh start helps.
        if (!Win32.IsWindow(_hwnd) || !WebViewAlive())
        {
            Relaunch();
            return;
        }
        DebugLog.Write($"wallpaper not attached ({_attachMethod}); attaching again");
        EnterWallpaperMode();
    }

    private bool WebViewAlive()
    {
        try { return Web.CoreWebView2 is { } core && core.BrowserProcessId != 0; }
        catch (InvalidOperationException) { return false; }
    }

    /// <summary>Explorer ended and took our window or its WebView2 down with its own (we were its child): start a fresh Verti once the desktop is back.</summary>
    private async void Relaunch()
    {
        if (_relaunching) return;
        _relaunching = true;
        DebugLog.Write("Explorer took the window or WebView2 down; relaunching");
        _statsTimer.Stop();
        _serverTimer.Stop();
        _tray?.Dispose();
        for (var i = 0; i < 60 && !WallpaperHost.DesktopReady(); i++) await Task.Delay(1000);
        ((App)Application.Current).Restart();
    }

    private bool RegisterEditHotkey(uint modifiers, uint key) =>
        Win32.RegisterHotKey(_hwnd, HotkeyEditMode, modifiers | Win32.MOD_NOREPEAT, key);

    /// <summary>Swaps the layout hotkey; if Windows refuses the new one, the old one stays.</summary>
    private void SetHotkey(uint modifiers, uint key)
    {
        string? error = null;
        if (!Hotkey.IsValid(modifiers, key))
            error = "Use Ctrl, Alt, Shift or Win with a letter, digit or F1–F12.";
        else
        {
            Win32.UnregisterHotKey(_hwnd, HotkeyEditMode);
            if (RegisterEditHotkey(modifiers, key))
            {
                _settings.HotkeyModifiers = modifiers;
                _settings.HotkeyKey = key;
                SettingsStore.Save(_settings);
                _tray?.SetHotkey(Hotkey.Text(modifiers, key));
            }
            else
            {
                error = $"{Hotkey.Text(modifiers, key)} is taken by Windows or another app.";
                RegisterEditHotkey(_settings.HotkeyModifiers, _settings.HotkeyKey);
            }
        }
        Post("hotkey", new { error });
        Post("settings", SettingsMessage());
    }

    /// <summary>The custom theme from the UI: every token, each "#RRGGBB"; null if anything is off.</summary>
    private static Dictionary<string, string>? ParseCustomTheme(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Object) return null;
        var tokens = new Dictionary<string, string>();
        foreach (var name in ThemeTokens)
        {
            if (!e.TryGetProperty(name, out var v) || v.ValueKind != JsonValueKind.String || !Regex.IsMatch(v.GetString()!, "^#[0-9a-fA-F]{6}$")) return null;
            tokens[name] = v.GetString()!.ToUpperInvariant();
        }
        return tokens;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        _hwnd = new WindowInteropHelper(this).Handle;
        HwndSource.FromHwnd(_hwnd)!.AddHook(WndProc);

        if (!Hotkey.IsValid(_settings.HotkeyModifiers, _settings.HotkeyKey))
            (_settings.HotkeyModifiers, _settings.HotkeyKey) = (Hotkey.Win | Hotkey.Shift, 0x44);
        if (!RegisterEditHotkey(_settings.HotkeyModifiers, _settings.HotkeyKey))
            DebugLog.Write($"could not register {Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey)} (already in use?)");

        var monitor = MonitorService.Pick(_settings.MonitorDevice);
        _monitorText = $"{monitor.Device.Replace(@"\\.\DISPLAY", "Display ")} · {monitor.Bounds.Width}×{monitor.Bounds.Height} {(monitor.IsPortrait ? "portrait" : "landscape")}";
        _monitor = monitor.Bounds;
        // One pixel short of the monitor: a focused window covering a whole monitor counts as fullscreen, and
        // Windows then drops that monitor's taskbar behind it. The missing row is under the taskbar anyway.
        _monitor.Bottom -= 1;
        _layoutPath = LayoutStore.PathFor(monitor.Device, _monitor.Height > _monitor.Width);
        EnterWallpaperMode();
        _clicks = new DesktopClickWatcher(OnDesktopClick, OnDesktopWheel);
        _tray = new TrayIcon(Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey), ToggleLayoutMode, OpenSettings, () => Application.Current.Shutdown());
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
        await core.AddScriptToExecuteOnDocumentCreatedAsync(
            $"window.vertiTheme = {JsonSerializer.Serialize(EffectiveTheme)}; window.vertiCustom = {JsonSerializer.Serialize(_settings.CustomTheme)};");
        core.Navigate("https://verti.local/index.html");
        UpdateMemoryLevel();
        _statsTimer.Start();
        _serverTimer.Start();
        if (_settings.EmberAtNight) Locate();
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
        var photo = new Uri(e.Request.Uri).AbsolutePath == "/background"
            ? PhotoLibrary.Image(_settings.BackgroundImage)
            : PhotoLibrary.Resolve(e.Request.Uri, _settings.PhotoFolders);
        if (photo is null)
        {
            e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
            return;
        }
        try
        {
            var stream = new FileStream(photo.Value.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 64 * 1024, FileOptions.SequentialScan);
            e.Response = env.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {photo.Value.Type}");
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
        _settings.CustomTheme, _settings.EmberAtNight, _settings.FollowReducedMotion, _settings.PauseWhenFullscreen,
        _settings.BackgroundImage, _settings.BackgroundOn,
        night = _night,
        sun = new { rise = Sun().Rise.ToString("HH:mm"), set = Sun().Set.ToString("HH:mm"), located = _where is not null },
        hotkey = Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey),
        monitor = _monitorText,
    };

    private void Post(string type, object? payload)
    {
        try
        {
            if (Web.CoreWebView2 is not { } core) return;
            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type, data = payload }, Json));
        }
        catch (InvalidOperationException) { } // WebView2 is gone (Explorer took the window down); a late reply has nowhere to go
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

            case "pickBackground":
            {
                var dialog = new Microsoft.Win32.OpenFileDialog
                {
                    Title = "Choose a background image",
                    Filter = "Images|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.bmp;*.avif",
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
                };
                if (dialog.ShowDialog(this) != true) break;
                _settings.BackgroundImage = dialog.FileName;
                _settings.BackgroundOn = true;
                SettingsStore.Save(_settings);
                Post("settings", SettingsMessage());
                break;
            }

            case "setHotkey" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("modifiers", out var mods) && mods.ValueKind == JsonValueKind.Number && mods.TryGetUInt32(out var m)
                    && data.TryGetProperty("key", out var vk) && vk.ValueKind == JsonValueKind.Number && vk.TryGetUInt32(out var k))
                    SetHotkey(m, k);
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
            {
                bool? Flag(string name) => data.TryGetProperty(name, out var f) && f.ValueKind is JsonValueKind.True or JsonValueKind.False ? f.GetBoolean() : null;
                if (data.TryGetProperty("theme", out var theme) && theme.ValueKind == JsonValueKind.String && theme.GetString() is "cream" or "ember" or "custom")
                    _settings.Theme = theme.GetString()!;
                if (data.TryGetProperty("customTheme", out var custom) && ParseCustomTheme(custom) is { } tokens) _settings.CustomTheme = tokens;
                if (Flag("emberAtNight") is { } atNight)
                {
                    _settings.EmberAtNight = atNight;
                    if (atNight && _where is null) Locate();
                }
                if (Flag("followReducedMotion") is { } followRm) _settings.FollowReducedMotion = followRm;
                if (Flag("pauseWhenFullscreen") is { } pauseFs) _settings.PauseWhenFullscreen = pauseFs;
                // Only clearing: a new picture comes from the file picker (pickBackground), never a path from the page.
                if (data.TryGetProperty("backgroundImage", out var bgImage) && bgImage.ValueKind == JsonValueKind.String && bgImage.GetString() == "")
                    (_settings.BackgroundImage, _settings.BackgroundOn) = ("", false);
                if (Flag("backgroundOn") is { } bgOn) _settings.BackgroundOn = bgOn && _settings.BackgroundImage.Length > 0;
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
            }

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
        if (msg == Win32.WM_DESTROY && !_closing) Relaunch();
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
