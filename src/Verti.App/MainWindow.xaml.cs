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

/// <summary>
/// Hosts the web dashboard. Two states:
///  - Wallpaper: attached behind the desktop icons, and usable: the mouse over Verti (where no icon or window
///    covers it) is posted to WebView2, so cards can be clicked, hovered and scrolled while the icons stay on top;
///    keys reach a focused text field through <see cref="DesktopKeyboard"/>.
///  - Layout mode (a hotkey, Win + Shift + D by default): a topmost window for moving, resizing, hiding and showing cards.
/// </summary>
public partial class MainWindow : Window
{
    private const int HotkeyEditMode = 1;
    private static readonly string[] ThemeTokens = ["bg", "card", "line", "text", "muted", "accent", "on-accent", "track", "soft", "clock"];
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly AppSettings _settings;
    private readonly SystemStatsService _stats = new();
    private readonly EventStore _events = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly TodoStore _todos = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly PlanStore _plans = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly HydrationStore _hydration = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly DietStore _diet = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly SubscriptionStore _subscriptions = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly MusicLibrary _music = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly FinanceStore _finance = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private readonly DispatcherTimer _financeTimer = new() { Interval = TimeSpan.FromMinutes(5) };
    private string? _financeError;
    private bool _financePolling, _financeAgain; // again: asked while a poll ran, e.g. an item added
    private List<Track> _tracks = [];
    private bool _musicScanning, _musicAgain;
    private readonly DispatcherTimer _reminderTimer = new() { Interval = TimeSpan.FromMinutes(1) };
    private DateTime? _lastReminder;
    private readonly GoogleSync _google;
    private readonly MediaService _media;
    private readonly YouTubeLibrary _youtube;
    private readonly DeviceSync _deviceSync;
    private readonly DispatcherTimer _statsTimer = new() { Interval = TimeSpan.FromSeconds(2) };
    private readonly HomeServerService _server = new();
    private readonly DispatcherTimer _serverTimer = new() { Interval = TimeSpan.FromSeconds(5) };

    private IntPtr _hwnd;
    private Win32.RECT _monitor;
    private MonitorInfo? _shown; // the monitor Verti is on, as last placed
    private string _layoutPath = "";
    private bool _editMode;
    private DesktopMouseWatcher? _mouse;
    private DesktopKeyboard? _keyboard;
    private TouchpadScroll? _touchpad;
    private IntPtr _input; // WebView2's input window, where the mouse is posted while Verti is wallpaper
    private Task<bool>? _press; // a left press over Verti: true once it was forwarded
    private bool _pressing, _hovering;
    private TrayIcon? _tray;
    private string? _bootScript; // the script that hands the page its theme and language before it loads
    private string _attachMethod = "none";
    private string _monitorDevice = "";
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
        Strings.Language = settings.Language == "tr" ? "tr" : "en";
        // Start in the theme's background, so launch shows no other color: the window, WebView2's own surface
        // (the variable applies from its very first frame) and, through the injected script below, the page.
        _night = IsNight();
        var bg = ThemeBackground();
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF" + bg);
        InitializeComponent();
        Background = new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#" + bg));
        _google = new GoogleSync(settings, _events, _todos,
            onState: () => { Post("google", _google!.State()); if (_deviceSync is not null) Post("deviceSync", _deviceSync.State()); },
            onData: () => { Post("todos", new { items = _todos.All() }); Post("eventsChanged", new { }); });
        _media = new MediaService(state => Post("media", state));
        _youtube = new YouTubeLibrary(settings, state => Post("youtube", state), videos => Post("youtubeVideos", videos));
        _deviceSync = new DeviceSync(settings, Path.Combine(AppPaths.DataDir, "verti.db"), state => Post("deviceSync", state), OnSyncedFromOtherDevice);
        _assistant = new Verti.Assistant.AssistantService(settings, Post, work => Dispatcher.BeginInvoke(work));

        Web.DefaultBackgroundColor = System.Drawing.ColorTranslator.FromHtml("#" + bg);

        SourceInitialized += OnSourceInitialized;
        Loaded += async (_, _) => await InitWebViewAsync();
        Closing += (_, _) => _closing = true;
        Closed += OnClosed;
        _statsTimer.Tick += (_, _) => OnTick();
        _serverTimer.Tick += (_, _) => { if (_settings.ServerAddress.Length > 0 && !_paused) PollServer(); };
        _financeTimer.Tick += (_, _) => { if (!_paused) PollFinance(); };
        _reminderTimer.Tick += (_, _) => { RemindToDrink(); RemindOfRenewals(); RemindOfTodos(); RemindOfEvents(); };
    }

    /// <summary>The theme on screen: Ember between sunset and sunrise if that's on.</summary>
    private string EffectiveTheme => _settings.EmberAtNight && _night ? "ember" : _settings.Theme;

    /// <summary>The theme's bg token without '#', for the window and WebView2 before the page draws.</summary>
    private string ThemeBackground() => EffectiveTheme switch
    {
        "ember" => "1C1C1C",
        "vice" => "1B1035",
        var id when _settings.CustomThemes.Find(c => c.Id == id)?.Colors.GetValueOrDefault("bg") is { } bg => bg.TrimStart('#'),
        _ => "F4EFE4",
    };

    private (DateTime Rise, DateTime Set) Sun() => SunTimes.For(DateTime.Now, Where);
    /// <summary>The place chosen on the astrology card, else Windows location, else none.</summary>
    private (double Lat, double Lon)? Where => _settings.Place is { } p ? (p.Lat, p.Lon) : _where;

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
        // A new Windows wallpaper (picked, slideshow, Spotlight) shows behind the cards within 2 s; not while paused.
        if (!_paused && _settings.BackgroundOn && _settings.BackgroundWallpaper && CurrentBackground() is var bg && bg?.Key != _background?.Key)
            Post("settings", SettingsMessage());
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
        if (!_paused) SendStats();
        ReattachIfLost();
    }

    internal static bool IsOwnPage(string? source) =>
        Uri.TryCreate(source, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.Host.Equals("verti.local", StringComparison.OrdinalIgnoreCase);

    private bool _sampling;

    /// <summary>
    /// Samples off the UI thread (listing every process takes a while, every 2 s, on the thread that also passes the
    /// mouse on) and posts the result. One at a time: the sampler keeps the last sample to compare with.
    /// </summary>
    private async void SendStats()
    {
        if (_sampling) return;
        _sampling = true;
        try { Post("stats", await Task.Run(_stats.Sample)); }
        catch (Exception ex) { ErrorLog.Write(ex); }
        finally { _sampling = false; }
    }

    /// <summary>
    /// Attaches again when the wallpaper lost its place: Explorer restarted and its desktop windows (our parent) are
    /// gone, or it wasn't up yet at start (the bottom-window fallback). Waits until the desktop is back.
    /// </summary>
    private void ReattachIfLost()
    {
        if (_editMode) return;
        var parent = Win32.GetParent(_hwnd);
        if (parent != IntPtr.Zero && Win32.IsWindow(parent))
        {
            KeepOnMonitor();
            return;
        }
        if (!WallpaperHost.DesktopReady()) return;
        // Explorer going down takes WebView2's window with it, even when ours survives: then only a fresh start helps.
        if (!Win32.IsWindow(_hwnd) || !WebViewAlive())
        {
            Relaunch();
            return;
        }
        DebugLog.Write($"wallpaper not attached ({_attachMethod}); attaching again");
        EnterWallpaperMode();
    }

    /// <summary>
    /// Follows the monitor when screens change under Verti: at login a second monitor can come up (or move) after
    /// Verti placed itself, which left it off its screen.
    /// </summary>
    private void KeepOnMonitor()
    {
        var monitor = MonitorService.Pick(_settings.MonitorDevice);
        var want = monitor.Bounds;
        want.Bottom -= 1; // as UseMonitor
        Win32.GetWindowRect(_hwnd, out var now);
        if (Web.ActualHeight * VisualTreeHelper.GetDpi(this).DpiScaleY < now.Height - 2) LiftSizeCap();
        if (monitor.Device == _monitorDevice && now.Equals(want))
        {
            // The taskbar moved, grew or (un)hid: the page keeps its cards clear of it.
            if (!monitor.Work.Equals(_shown?.Work)) { _shown = monitor; Post("settings", SettingsMessage()); }
            return;
        }
        DebugLog.Write($"screens changed: {monitor.Device} at {want.Left},{want.Top}; was at {now.Left},{now.Top}; placing again");
        UseMonitor(monitor);
        EnterWallpaperMode();
        Post("layout", new { saved = LayoutStore.Load(_layoutPath) });
        Post("settings", SettingsMessage());
    }

    /// <summary>
    /// WPF keeps the page within the largest window size Windows last reported (WM_GETMINMAXINFO: all screens
    /// together plus a frame), and a child window like the wallpaper rarely gets a new report. One from while the
    /// portrait monitor was asleep kept the page 1100 px tall on its 1920 px screen. Our own report lifts that cap.
    /// </summary>
    private void LiftSizeCap()
    {
        DebugLog.Write($"page smaller than the window ({Web.ActualHeight}); lifting WPF's size cap");
        var info = new Win32.MINMAXINFO { ptMaxTrackSize = new Win32.POINT { X = short.MaxValue, Y = short.MaxValue } };
        Win32.SendMessage(_hwnd, Win32.WM_GETMINMAXINFO, IntPtr.Zero, ref info);
        InvalidateMeasure();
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
        _financeTimer.Stop();
        _reminderTimer.Stop();
        _tray?.Dispose();
        _assistant?.Dispose(); // the microphone, and the GPU memory a model holds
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
            error = Strings.T("Use Ctrl, Alt, Shift or Win with a letter, digit or F1–F12.");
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
                error = Strings.T("{0} is taken by Windows or another app.", Hotkey.Text(modifiers, key));
                RegisterEditHotkey(_settings.HotkeyModifiers, _settings.HotkeyKey);
            }
        }
        Post("hotkey", new { error });
        Post("settings", SettingsMessage());
    }

    private bool IsTheme(string name) => name is "cream" or "ember" or "vice" || _settings.CustomThemes.Exists(c => c.Id == name);

    /// <summary>
    /// The custom themes from the UI: up to 50, each with an id (lowercase letters, digits, '-'; not a built-in one;
    /// unique), a name of 1–40 chars and every color. Null if anything is off.
    /// </summary>
    internal static List<CustomTheme>? ParseCustomThemes(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Array || e.GetArrayLength() > 50) return null;
        var list = new List<CustomTheme>();
        foreach (var t in e.EnumerateArray())
        {
            if (t.ValueKind != JsonValueKind.Object) return null;
            var id = t.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString()! : "";
            var name = t.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString()!.Trim() : "";
            if (!Regex.IsMatch(id, "^[a-z0-9-]{1,40}$") || id is "cream" or "ember" or "vice" || list.Exists(c => c.Id == id) || name.Length is 0 or > 40
                || !t.TryGetProperty("colors", out var colors) || ParseCustomTheme(colors) is not { } tokens) return null;
            list.Add(new() { Id = id, Name = name, Colors = tokens });
        }
        return list;
    }

    /// <summary>A custom theme's colors from the UI: every token, each "#RRGGBB"; null if anything is off.</summary>
    private static Dictionary<string, string>? ParseCustomTheme(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Object) return null;
        var tokens = new Dictionary<string, string>();
        foreach (var name in ThemeTokens)
        {
            if (name == "clock" && !e.TryGetProperty(name, out _)) { tokens[name] = tokens["text"]; continue; } // made before the clock color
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

        UseMonitor(MonitorService.Pick(_settings.MonitorDevice));
        EnterWallpaperMode();
        _mouse = new DesktopMouseWatcher(_monitor, OnDesktopMouse);
        _keyboard = new DesktopKeyboard(OnKeyCommand);
        _touchpad = new TouchpadScroll(OnTouchpadScroll);
        _tray = NewTray();
        InitAssistant();
    }

    /// <summary>Takes this monitor's area and its own saved layout.</summary>
    private void UseMonitor(MonitorInfo monitor)
    {
        _monitorDevice = monitor.Device;
        _shown = monitor;
        _monitor = monitor.Bounds;
        // One pixel short of the monitor: a focused window covering a whole monitor counts as fullscreen, and
        // Windows then drops that monitor's taskbar behind it. The missing row is under the taskbar anyway.
        _monitor.Bottom -= 1;
        _layoutPath = LayoutStore.PathFor(monitor.Device, monitor.IsPortrait);
        if (_mouse is not null) _mouse.Area = _monitor;
    }

    private static string MonitorText(MonitorInfo m) =>
        Strings.T("Display {0}", m.Device.Replace(@"\\.\DISPLAY", "")) + $" · {m.Bounds.Width}×{m.Bounds.Height} "
        + Strings.T(m.IsPortrait ? "portrait" : "landscape") + (m.IsPrimary ? " · " + Strings.T("main") : "");

    /// <summary>
    /// The page applies the theme and language before it shows anything (app.js, i18n.js), instead of waiting for
    /// the settings message. Set again when the language changes, as the page then reloads.
    /// </summary>
    private async Task SetBootScriptAsync()
    {
        var core = Web.CoreWebView2;
        if (_bootScript is not null) core.RemoveScriptToExecuteOnDocumentCreated(_bootScript);
        _bootScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(
            $"window.vertiTheme = {JsonSerializer.Serialize(EffectiveTheme)}; window.vertiCustom = {JsonSerializer.Serialize(_settings.CustomThemes, Json)}; window.vertiLang = {JsonSerializer.Serialize(Strings.Language)};");
    }

    /// <summary>A new language: the tray menu is made again and the page reloads in it (it asks for its data again).</summary>
    private async void ChangeLanguage()
    {
        _tray?.Dispose();
        _tray = NewTray();
        await SetBootScriptAsync();
        Web.CoreWebView2.Reload();
    }

    private TrayIcon NewTray() =>
        new(Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey), ToggleLayoutMode, OpenSettings, () => Application.Current.Shutdown());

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

        // SmartScreen checks every page load and waits about 2 s on our made-up address (each start and language
        // change). Verti only loads its own files, so there is nothing for it to check.
        core.Settings.IsReputationCheckingRequired = false;
        core.Settings.IsZoomControlEnabled = false; // Ctrl + wheel would change it behind Settings → Size
        Web.ZoomFactor = _settings.Scale is >= 0.5 and <= 2 ? _settings.Scale : 1;
        core.WebMessageReceived += OnWebMessage;
        core.AddWebResourceRequestedFilter(PhotoLibrary.Origin + "*", CoreWebView2WebResourceContext.All);
        core.AddWebResourceRequestedFilter(MusicLibrary.Origin + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnPhotoRequested;
        await SetBootScriptAsync();
        core.Navigate("https://verti.local/index.html");
        UpdateMemoryLevel();
        _statsTimer.Start();
        _serverTimer.Start();
        _financeTimer.Start();
        _reminderTimer.Start();
        if (_settings.EmberAtNight || _settings.UseLocation) Locate();
        await _media.StartAsync();
    }

    // ---------- Modes ----------

    private void EnterWallpaperMode()
    {
        _editMode = false;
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
        if (_keyboard is not null) _keyboard.Active = false;
        WallpaperHost.Detach(_hwnd, _monitor);
        Activate();
        Post("mode", new { edit = true, attach = AttachForUi });
        UpdateMemoryLevel();
    }

    /// <summary>
    /// As wallpaper, WebView2 is told to keep its memory low (it trims caches; pages keep running); while the widgets
    /// are being arranged it works normally, so they respond at full speed.
    /// </summary>
    private void UpdateMemoryLevel()
    {
        if (Web.CoreWebView2 is not { } core) return;
        core.MemoryUsageTargetLevel = _editMode ? CoreWebView2MemoryUsageTargetLevel.Normal : CoreWebView2MemoryUsageTargetLevel.Low;
    }

    private void ToggleLayoutMode()
    {
        if (_editMode) EnterWallpaperMode();
        else EnterEditMode();
    }

    private void OpenSettings() => Post("openSettings", new { });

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

    // ---------- Messaging with the web UI ----------

    /// <summary>Sends the URLs of the photo folders' pictures.</summary>
    private async void SendPhotos()
    {
        var folders = _settings.PhotoFolders.ToList();
        var items = await Task.Run(() => PhotoLibrary.List(folders));
        if (folders.SequenceEqual(_settings.PhotoFolders)) Post("photos", new { folders, items });
    }

    /// <summary>
    /// Sends the music folders' songs: first the last list with `scanning`, then the list once the folders are read
    /// again. A request while a scan runs makes one more scan after it, for folders that changed meanwhile.
    /// </summary>
    private async void SendMusic()
    {
        if (_musicScanning) { _musicAgain = true; return; }
        _musicScanning = true;
        do
        {
            _musicAgain = false;
            var folders = _settings.MusicFolders.ToList();
            Post("music", new { folders, scanning = true, tracks = _tracks });
            try { _tracks = await Task.Run(() => _music.Scan(folders)); }
            catch (Exception ex) { ErrorLog.Write(ex); }
        } while (_musicAgain);
        _musicScanning = false;
        Post("music", new { folders = _settings.MusicFolders, scanning = false, tracks = _tracks });
    }

    /// <summary>Answers https://music.verti.local/… with a song (in byte ranges, for seeking) or its cover, if inside a music folder.</summary>
    private async void OnMusicRequested(CoreWebView2WebResourceRequestedEventArgs e)
    {
        var env = Web.CoreWebView2.Environment;
        var url = e.Request.Uri;
        try
        {
            if (MusicLibrary.ResolveArt(url, _settings.MusicFolders) is { } song)
            {
                var deferral = e.GetDeferral();
                try
                {
                    var cover = await MusicLibrary.Cover(song);
                    e.Response = cover is { } c
                        ? env.CreateWebResourceResponse(c.Body, 200, "OK", $"Content-Type: {c.Type}")
                        : env.CreateWebResourceResponse(null, 404, "Not Found", "");
                }
                catch (Exception ex)
                {
                    DebugLog.Write($"music cover unreadable: {ex.Message}");
                    e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
                }
                finally { deferral.Complete(); }
                return;
            }
            if (MusicLibrary.Resolve(url, _settings.MusicFolders) is not { } file)
            {
                e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
                return;
            }
            var range = e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : null;
            var (body, status, reason, headers) = MusicLibrary.Serve(file.Path, file.Type, range);
            e.Response = env.CreateWebResourceResponse(body, status, reason, headers);
        }
        catch (IOException) { e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", ""); }
        catch (UnauthorizedAccessException) { e.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", ""); }
    }

    /// <summary>Answers https://photos.verti.local/… with the image file, if it is one inside a photo folder.</summary>
    private void OnPhotoRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (e.Request.Uri.StartsWith(MusicLibrary.Origin, StringComparison.OrdinalIgnoreCase)) { OnMusicRequested(e); return; }
        var env = Web.CoreWebView2.Environment;
        var photo = new Uri(e.Request.Uri).AbsolutePath == "/background"
            ? _background is { } bg && File.Exists(bg.Path) ? (bg.Path, PhotoLibrary.TypeOf(bg.Path) ?? "image/jpeg") : null // Windows may keep the wallpaper without an extension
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

    /// <summary>Sends the finance card's state, fetches the latest prices, keeps them as today's and sends it again.</summary>
    private async void PollFinance()
    {
        Post("finance", _finance.State(_financeError));
        if (_financePolling) { _financeAgain = true; return; }
        _financePolling = true;
        try
        {
            do
            {
                _financeAgain = false;
                var items = _finance.Items();
                if (items.Count == 0) return;
                var (prices, error) = await FinanceService.Fetch(items);
                var now = DateTime.Now;
                foreach (var (id, (price, change)) in prices)
                    if (_finance.Has(id)) _finance.SetPrice(id, now.Date, price, change, now); // not one removed while this ran
                _financeError = error;
                Post("finance", _finance.State(_financeError));
            }
            while (_financeAgain);
        }
        finally { _financePolling = false; }
    }

    /// <summary>A coin just added: its past year, so its graph is full at once. Today's price comes from the next poll.</summary>
    private async void FillCoinHistory(FinanceItem coin)
    {
        var today = DateTime.Today;
        var history = await FinanceService.CoinHistory(coin.Code);
        if (_finance.Has(coin.Id)) _finance.SetPrices(coin.Id, history.Where(p => p.Day < today).Select(p => (p.Day, p.Price)));
        Post("finance", _finance.State(_financeError));
    }

    /// <summary>Sends the coins matching a search; `query` as the page sent it, so it can drop answers to older searches.</summary>
    /// <summary>Sends Open Food Facts' products for a search; `query` as the page sent it, so it can drop older answers.</summary>
    private async void SearchFoods(string query, string text)
    {
        var found = await FoodSearch.Find(text);
        Post("foodResults", new { query, items = found, error = found is null ? Strings.T("Can't reach {0}.", "Open Food Facts") : null });
    }

    /// <summary>Sends a product's values (null when it has none listed), for the page to save as one of the owner's foods.</summary>
    private async void SendFoodProduct(string code)
    {
        try { Post("foodProduct", new { code, item = await FoodSearch.Product(code), error = (string?)null }); }
        catch (Exception ex) when (ex is System.Net.Http.HttpRequestException or TaskCanceledException or JsonException)
        {
            DebugLog.Write($"open food facts product: {ex.Message}");
            Post("foodProduct", new { code, item = (FoodProduct?)null, error = Strings.T("Can't reach {0}.", "Open Food Facts") });
        }
    }

    private async void SearchCoins(string query, string text)
    {
        var found = await FinanceService.SearchCoins(text);
        Post("cryptoResults", new { query, items = found?.Select(c => new { c.Id, c.Name, c.Symbol }), error = found is null ? Strings.T("Can't reach {0}.", "CoinGecko") : null });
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
        _settings.Theme, _settings.Animations, _settings.UserName, _settings.Language, _settings.MonitorDevice, _settings.ServerAddress, _settings.PhotoFolders, _settings.MusicFolders,
        serverPassword = _server.HasPassword, // whether one is saved; the password itself never goes to the UI
        startWithWindows = Startup.IsEnabled,
        _settings.CustomThemes, _settings.EmberAtNight, _settings.FollowReducedMotion, _settings.PauseWhenFullscreen, _settings.Scale,
        _settings.BackgroundImage, _settings.BackgroundOn, _settings.BackgroundWallpaper, _settings.BackgroundTransparency, _settings.CardTransparency,
        background = (_background = CurrentBackground()) is { } bg ? new { key = bg.Key, fit = bg.Fit } : null,
        _settings.HeadingFont, _settings.TextFont, _settings.ClockFont, _settings.DateFont, _settings.Clock24, _settings.DateFormat, _settings.SnapCards, _settings.EventRemind, _settings.BirthDate, _settings.SetupDone,
        night = _night,
        sun = new { rise = Sun().Rise.ToString("HH:mm"), set = Sun().Set.ToString("HH:mm"), located = Where is not null },
        _settings.Place,
        hotkey = Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey),
        monitor = _monitorDevice,
        // Window pixels the taskbar takes at each edge of the monitor; the page keeps its cards clear of them.
        insets = _shown is { } m ? new { top = m.Work.Top - m.Bounds.Top, right = m.Bounds.Right - m.Work.Right, bottom = m.Bounds.Bottom - m.Work.Bottom, left = m.Work.Left - m.Bounds.Left } : null,
        monitors = MonitorService.All().Select(m => new { device = m.Device, text = MonitorText(m) }),
        assistant = AssistantSettings(),
    };

    private (string Path, string Fit, string Key)? _background; // as last sent to the page

    /// <summary>The picture behind the cards: the chosen file, or the monitor's Windows wallpaper; null = none.</summary>
    private (string Path, string Fit, string Key)? CurrentBackground()
    {
        if (!_settings.BackgroundOn) return null;
        if (!_settings.BackgroundWallpaper)
            return _settings.BackgroundImage.Length > 0 ? (_settings.BackgroundImage, "cover", _settings.BackgroundImage) : null;
        if (DesktopWallpaper.For(_monitor.Left, _monitor.Top) is not { } wall) return null;
        // The key changes with the file, so the page loads the new picture (Spotlight and slideshows keep one path).
        return (wall.Path, wall.Fit, $"{wall.Path}|{File.GetLastWriteTimeUtc(wall.Path).Ticks}");
    }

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
        // Only Verti's own page gives orders (save settings, set the clipboard, keep a key, quit): not a frame from
        // elsewhere, such as YouTube's player.
        if (!IsOwnPage(e.Source)) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        root.TryGetProperty("data", out var data);

        switch (type)
        {
            case "ready":
                Post("settings", SettingsMessage());
                Post("mode", new { edit = _editMode, attach = AttachForUi });
                SendStats();
                Post("layout", new { saved = LayoutStore.Load(_layoutPath) });
                Post("google", _google.State());
                _google.SyncNow();
                Post("deviceSync", _deviceSync.State());
                _deviceSync.SyncNow();
                _media.Refresh();
                PollServer();
                PollFinance();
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
                if (data.TryGetProperty("key", out var useKey) && useKey.ValueKind == JsonValueKind.String) { _google.Use(useKey.GetString()!); _deviceSync.SyncNow(); }
                break;

            case "googleSignOut" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("key", out var outKey) && outKey.ValueKind == JsonValueKind.String) _google.SignOut(outKey.GetString()!);
                break;

            case "getGoogle":
                Post("google", _google.State());
                break;

            case "googleSync":
                _google.SyncNow();
                _deviceSync.SyncNow();
                break;

            case "getDeviceSync":
                Post("deviceSync", _deviceSync.State());
                break;

            case "setDeviceSync" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("on", out var syncOn) && syncOn.ValueKind is JsonValueKind.True or JsonValueKind.False) _deviceSync.SetOn(syncOn.GetBoolean());
                break;

            case "deviceSyncConnect":
                _deviceSync.Connect();
                break;

            case "deviceSyncCancelConnect":
                _deviceSync.CancelConnect();
                break;

            case "getYoutube":
                _youtube.Refresh();
                break;

            case "getYoutubeVideos" when data.ValueKind == JsonValueKind.Object
                && data.TryGetProperty("id", out var playlist) && playlist.ValueKind == JsonValueKind.String
                && Regex.IsMatch(playlist.GetString()!, "^[A-Za-z0-9_-]{2,64}$"):
                _youtube.SendVideos(playlist.GetString()!);
                break;

            case "youtubeConnect":
                _youtube.Connect();
                break;

            case "youtubeCancelConnect":
                _youtube.CancelConnect();
                break;

            case "saveLayout" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("pages", out var pages) && pages.ValueKind == JsonValueKind.Array)
                    LayoutStore.Save(_layoutPath, data);
                break;

            case "getEvents" when data.ValueKind == JsonValueKind.Object:
                if (EventStore.TryParseRange(data, out var from, out var to))
                    Post("events", new { from, to, items = _events.Range(from, to) });
                break;

            case "saveEvent" when data.ValueKind == JsonValueKind.Object:
                if (EventStore.TryParse(data, out var ev)) { _events.Save(ev); _google.LocalChanged(); }
                else DebugLog.Write("rejected an invalid event from the UI");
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
                    Title = Strings.T("Add a folder to the photo album"),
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

            case "getMusic":
                SendMusic();
                break;

            case "addMusicFolder":
            {
                var dialog = new Microsoft.Win32.OpenFolderDialog
                {
                    Title = Strings.T("Add a music folder"),
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
                };
                if (dialog.ShowDialog(this) != true) break;
                if (_settings.MusicFolders.Contains(dialog.FolderName, StringComparer.OrdinalIgnoreCase)) break;
                _settings.MusicFolders.Add(dialog.FolderName);
                SettingsStore.Save(_settings);
                Post("settings", SettingsMessage());
                SendMusic();
                break;
            }

            case "removeMusicFolder" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("folder", out var goneMusic) && goneMusic.ValueKind == JsonValueKind.String
                    && _settings.MusicFolders.Remove(goneMusic.GetString()!))
                {
                    SettingsStore.Save(_settings);
                    Post("settings", SettingsMessage());
                    SendMusic();
                }
                break;

            case "pickBackground":
            {
                var dialog = new Microsoft.Win32.OpenFileDialog
                {
                    Title = Strings.T("Choose a background image"),
                    Filter = Strings.T("Images") + "|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.bmp;*.avif",
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
                };
                if (dialog.ShowDialog(this) != true) break;
                _settings.BackgroundImage = dialog.FileName;
                _settings.BackgroundOn = true;
                _settings.BackgroundWallpaper = false;
                SettingsStore.Save(_settings);
                Post("settings", SettingsMessage());
                break;
            }

            case "setMonitor" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("device", out var device) && device.ValueKind == JsonValueKind.String
                    && MonitorService.All().FirstOrDefault(m => m.Device == device.GetString()) is { } chosen)
                {
                    _settings.MonitorDevice = chosen.Device;
                    SettingsStore.Save(_settings);
                    UseMonitor(chosen);
                    // Same mode, new place.
                    if (_editMode) EnterEditMode();
                    else EnterWallpaperMode();
                    Post("layout", new { saved = LayoutStore.Load(_layoutPath) });
                    Post("settings", SettingsMessage());
                }
                break;

            case "keyboard" when data.ValueKind == JsonValueKind.Object && _keyboard is not null: // a text field got or lost focus
                _keyboard.Target = InputWindow();
                _keyboard.Active = !_editMode && data.TryGetProperty("active", out var active) && active.ValueKind == JsonValueKind.True;
                break;

            case "setClipboard" when data.ValueKind == JsonValueKind.Object: // Ctrl + C / X in a text field
                if (data.TryGetProperty("text", out var clip) && clip.ValueKind == JsonValueKind.String && clip.GetString() is { Length: > 0 and <= 100_000 } copied)
                    try { Clipboard.SetText(copied); } catch (Exception ex) { DebugLog.Write($"clipboard: {ex.Message}"); }
                break;

            case "setHotkey" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("modifiers", out var mods) && mods.ValueKind == JsonValueKind.Number && mods.TryGetUInt32(out var m)
                    && data.TryGetProperty("key", out var vk) && vk.ValueKind == JsonValueKind.Number && vk.TryGetUInt32(out var k))
                    SetHotkey(m, k);
                break;

            case "getDiet":
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "saveFood":
                if (DietStore.TryParseFood(data, out var food)) _diet.SaveFood(food);
                else DebugLog.Write("rejected an invalid food from the UI");
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "deleteFood" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var foodId) && foodId.ValueKind == JsonValueKind.String) _diet.DeleteFood(foodId.GetString()!);
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "saveEntry":
                if (!DietStore.TryParseEntry(data, out var eaten) || !_diet.SaveEntry(eaten.Id, eaten.Meal, eaten.Food, eaten.Amount, DateTime.Now))
                    DebugLog.Write("rejected an invalid diet entry from the UI");
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "deleteEntry" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var entryId) && entryId.ValueKind == JsonValueKind.String) _diet.DeleteEntry(entryId.GetString()!);
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "saveDietGoal" when DietStore.TryApplyGoal(data, _settings):
                SettingsStore.Save(_settings);
                Post("diet", _diet.State(_settings, DateTime.Now));
                break;

            case "searchFoods" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("query", out var foodQuery) && foodQuery.ValueKind == JsonValueKind.String && foodQuery.GetString()!.Trim() is { Length: > 0 and <= 100 } foodText)
                    SearchFoods(foodQuery.GetString()!, foodText);
                break;

            case "getFoodProduct" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("code", out var code) && code.ValueKind == JsonValueKind.String) SendFoodProduct(code.GetString()!);
                break;

            case "getHydration":
                Post("hydration", _hydration.State(_settings, DateTime.Now));
                break;

            case "drink" when HydrationStore.TryParseDrink(data, out var ml):
                _hydration.Add(DateTime.Now, ml);
                Post("hydration", _hydration.State(_settings, DateTime.Now));
                break;

            case "undoDrink":
                _hydration.UndoLast(DateTime.Now);
                Post("hydration", _hydration.State(_settings, DateTime.Now));
                break;

            case "saveHydration" when HydrationStore.TryApplyGoal(data, _settings):
                SettingsStore.Save(_settings);
                Post("hydration", _hydration.State(_settings, DateTime.Now));
                break;

            case "getSubscriptions":
                Post("subscriptions", _subscriptions.State());
                break;

            case "saveSubscription":
                if (SubscriptionStore.TryParse(data, out var sub)) _subscriptions.Save(sub);
                else DebugLog.Write("rejected an invalid subscription from the UI");
                Post("subscriptions", _subscriptions.State());
                break;

            case "deleteSubscription" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var subId) && subId.ValueKind == JsonValueKind.String)
                    _subscriptions.Delete(subId.GetString()!);
                Post("subscriptions", _subscriptions.State());
                break;

            case "locate": // the astrology card's "Use my location"
                _settings.UseLocation = true;
                SettingsStore.Save(_settings);
                Locate(); // answers with settings, located or not
                break;

            case "getFinance":
                Post("finance", _finance.State(_financeError));
                break;

            case "saveFinanceItem":
                if (FinanceStore.TryParseItem(data, out var financeItem))
                {
                    if (_finance.Add(financeItem) && financeItem.Kind == "crypto") FillCoinHistory(financeItem);
                    PollFinance();
                }
                else DebugLog.Write("rejected an invalid finance item from the UI");
                break;

            case "deleteFinanceItem" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var financeId) && financeId.ValueKind == JsonValueKind.String)
                    _finance.Delete(financeId.GetString()!);
                Post("finance", _finance.State(_financeError));
                break;

            case "saveHolding":
                if (FinanceStore.TryParseHolding(data, DateTime.Today, out var holding) && _finance.Has(holding.Item)) _finance.SaveHolding(holding);
                else DebugLog.Write("rejected an invalid holding from the UI");
                Post("finance", _finance.State(_financeError));
                break;

            case "deleteHolding" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var holdingId) && holdingId.ValueKind == JsonValueKind.String)
                    _finance.DeleteHolding(holdingId.GetString()!);
                Post("finance", _finance.State(_financeError));
                break;

            case "setFundPrice":
                if (FinanceStore.TryParseManualPrice(data, DateTime.Today, out var fund, out var fundDay, out var fundPrice) && _finance.Has(fund))
                    _finance.SetManualPrice(fund, fundDay, fundPrice, DateTime.Now);
                else DebugLog.Write("rejected an invalid fund price from the UI");
                Post("finance", _finance.State(_financeError));
                break;

            case "getFinanceHistory" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var historyId) && historyId.ValueKind == JsonValueKind.String
                    && data.TryGetProperty("days", out var days) && days.TryGetInt32(out var dayCount) && dayCount is 7 or 30 or 365)
                {
                    var item = historyId.GetString()!;
                    Post("financeHistory", new { id = item, days = dayCount, points = _finance.History(item, DateTime.Today.AddDays(1 - dayCount), DateTime.Today).Select(p => new { p.Date, p.Price }) });
                }
                break;

            case "searchCrypto" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("query", out var query) && query.ValueKind == JsonValueKind.String && query.GetString()!.Trim() is { Length: > 0 and <= 50 } text)
                    SearchCoins(query.GetString()!, text);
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
                if (data.TryGetProperty("customThemes", out var customs) && ParseCustomThemes(customs) is { } list)
                {
                    _settings.CustomThemes = list;
                    if (!IsTheme(_settings.Theme)) _settings.Theme = "cream"; // the one on screen was deleted
                }
                if (data.TryGetProperty("theme", out var theme) && theme.ValueKind == JsonValueKind.String && IsTheme(theme.GetString()!))
                    _settings.Theme = theme.GetString()!;
                if (Flag("emberAtNight") is { } atNight)
                {
                    _settings.EmberAtNight = atNight;
                    if (atNight && _where is null) Locate();
                }
                if (Flag("followReducedMotion") is { } followRm) _settings.FollowReducedMotion = followRm;
                if (Flag("pauseWhenFullscreen") is { } pauseFs) _settings.PauseWhenFullscreen = pauseFs;
                // Only clearing: a new picture comes from the file picker (pickBackground), never a path from the page.
                if (data.TryGetProperty("backgroundImage", out var bgImage) && bgImage.ValueKind == JsonValueKind.String && bgImage.GetString() == "")
                    (_settings.BackgroundImage, _settings.BackgroundOn) = ("", _settings.BackgroundOn && _settings.BackgroundWallpaper);
                if (Flag("backgroundWallpaper") is { } wallpaper) _settings.BackgroundWallpaper = wallpaper;
                _settings.BackgroundOn &= _settings.BackgroundWallpaper || _settings.BackgroundImage.Length > 0; // nothing to show: off
                if (Flag("backgroundOn") is { } bgOn) _settings.BackgroundOn = bgOn && (_settings.BackgroundWallpaper || _settings.BackgroundImage.Length > 0);
                int? Percent(string name) => data.TryGetProperty(name, out var p) && p.TryGetInt32(out var v) && v is >= 0 and <= 100 ? v : null;
                if (Percent("backgroundTransparency") is { } bgT) _settings.BackgroundTransparency = bgT;
                if (Percent("cardTransparency") is { } cardT) _settings.CardTransparency = cardT;
                // A font family name only (the page offers a fixed list); it goes into CSS.
                string? Font(string name) => data.TryGetProperty(name, out var f) && f.ValueKind == JsonValueKind.String && Regex.IsMatch(f.GetString()!, "^[A-Za-z ]{1,40}$") ? f.GetString() : null;
                if (Font("headingFont") is { } headingFont) _settings.HeadingFont = headingFont;
                if (Font("textFont") is { } textFont) _settings.TextFont = textFont;
                if (Font("clockFont") is { } clockFont) _settings.ClockFont = clockFont;
                if (Font("dateFont") is { } dateFont) _settings.DateFont = dateFont;
                if (Flag("clock24") is { } clock24) _settings.Clock24 = clock24;
                if (Flag("snapCards") is { } snapCards) _settings.SnapCards = snapCards;
                if (data.TryGetProperty("eventRemind", out var er) && er.ValueKind == JsonValueKind.Number && er.TryGetInt32(out var eventRemind)
                    && EventStore.RemindChoices.Contains(eventRemind)) _settings.EventRemind = eventRemind;
                if (data.TryGetProperty("place", out var placeData) && SettingsStore.TryParsePlace(placeData, out var place))
                {
                    _settings.Place = place;
                    _night = IsNight();
                    Post("settings", SettingsMessage()); // new sunrise and sunset
                }
                if (data.TryGetProperty("birthDate", out var birth) && birth.ValueKind == JsonValueKind.String && SettingsStore.IsBirthDate(birth.GetString()!))
                    _settings.BirthDate = birth.GetString()!;
                if (data.TryGetProperty("dateFormat", out var dateFormat) && dateFormat.GetString() is "long" or "medium" or "short")
                    _settings.DateFormat = dateFormat.GetString()!;
                if (Flag("animations") is { } anim) _settings.Animations = anim;
                if (Flag("setupDone") is { } setupDone) _settings.SetupDone = setupDone;
                if (data.TryGetProperty("scale", out var scale) && scale.ValueKind == JsonValueKind.Number && scale.GetDouble() is >= 0.5 and <= 2 and var zoom)
                    Web.ZoomFactor = _settings.Scale = zoom;
                if (data.TryGetProperty("userName", out var name) && name.ValueKind == JsonValueKind.String && name.GetString() is { Length: <= 100 } userName)
                    _settings.UserName = userName;
                if (data.TryGetProperty("language", out var language) && language.ValueKind == JsonValueKind.String
                    && language.GetString() is "en" or "tr" && language.GetString() != _settings.Language)
                {
                    _settings.Language = Strings.Language = language.GetString()!;
                    ChangeLanguage();
                }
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
                if (data.TryGetProperty("edit", out var edit) && edit.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    if (edit.GetBoolean()) EnterEditMode();
                    else EnterWallpaperMode();
                }
                break;

            case "quit":
                Application.Current.Shutdown();
                break;

            default:
                OnAssistantMessage(type, data);
                break;
        }
        if (type is not null && SyncedEdits.Contains(type)) _deviceSync.LocalChanged();
    }

    /// <summary>Messages that change something sync between devices carries (Services/DeviceSyncData.cs).</summary>
    private static readonly HashSet<string> SyncedEdits =
    [
        "saveSettings", "locate", "savePlan", "deletePlan", "saveSubscription", "deleteSubscription", "drink", "undoDrink", "saveHydration",
        "saveFood", "deleteFood", "saveEntry", "deleteEntry", "saveDietGoal", "saveFinanceItem", "deleteFinanceItem", "saveHolding",
        "deleteHolding", "setFundPrice", "saveAssistant",
    ];

    /// <summary>Another device's changes were written here: show them.</summary>
    private void OnSyncedFromOtherDevice(HashSet<string> changed)
    {
        bool Setting(string name) => changed.Contains("settings:" + name);
        if (changed.Contains("plans") || changed.Contains("milestones")) Post("plans", new { items = _plans.All() });
        if (changed.Contains("subscriptions")) Post("subscriptions", _subscriptions.State());
        if (changed.Contains("drinks") || Setting(nameof(AppSettings.HydrationTarget)) || Setting(nameof(AppSettings.HydrationSizes)) || Setting(nameof(AppSettings.HydrationRemind)))
            Post("hydration", _hydration.State(_settings, DateTime.Now));
        if (changed.Contains("foods") || changed.Contains("diet_entries") || changed.Any(c => c.StartsWith("settings:Diet")))
            Post("diet", _diet.State(_settings, DateTime.Now));
        if (changed.Any(c => c.StartsWith("finance_"))) Post("finance", _finance.State(_financeError));
        if (!changed.Any(c => c.StartsWith("settings:"))) return;
        if (!IsTheme(_settings.Theme)) _settings.Theme = "cream"; // its theme was deleted on the other device
        if (Setting(nameof(AppSettings.Place)) || Setting(nameof(AppSettings.UseLocation))) _night = IsNight();
        if (Setting(nameof(AppSettings.ServerAddress))) PollServer();
        if (Setting(nameof(AppSettings.Language)))
        {
            Strings.Language = _settings.Language;
            ChangeLanguage(); // the page reloads, and asks for everything again
            return;
        }
        Post("settings", SettingsMessage());
    }

    // ---------- Win32 ----------

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == Win32.WM_DESTROY && !_closing) Relaunch();
        if (msg == Win32.WM_WINDOWPOSCHANGING) WallpaperHost.OnWindowPosChanging(hwnd, lParam);
        if (msg == Win32.WM_HOTKEY && wParam.ToInt32() == HotkeyEditMode)
        {
            ToggleLayoutMode();
            handled = true;
        }
        if (msg == Win32.WM_HOTKEY && wParam.ToInt32() == HotkeyAssistant)
        {
            _assistant?.ToggleListening();
            handled = true;
        }
        return IntPtr.Zero;
    }

    /// <summary>Every minute: a Windows notification when a drink of water is due (HydrationStore.ReminderDue).</summary>
    private void RemindToDrink()
    {
        if (_settings.HydrationRemind <= 0 || _paused) return;
        var now = DateTime.Now;
        var today = _hydration.Days(now, 1)[0];
        if (!HydrationStore.ReminderDue(now, _settings.HydrationRemind, today, _settings.HydrationTarget, _hydration.LastDrink(now), _lastReminder)) return;
        _lastReminder = now;
        _tray?.Notify(Strings.T("Time for some water"), Strings.T("{0} of {1} ml today", today, _settings.HydrationTarget));
    }

    /// <summary>Every minute: one Windows notification for the subscriptions renewing today or tomorrow, once per renewal.</summary>
    private void RemindOfRenewals()
    {
        if (_paused) return; // shown once the fullscreen app ends
        var now = DateTime.Now;
        var due = _subscriptions.TakeDueReminders(now);
        if (due.Count == 0) return;
        _tray?.Notify(Strings.T("Subscriptions renewing"), string.Join("\n", due.Select(d => Strings.T(
            d.Next == now.Date ? "{0} renews today: {1}" : "{0} renews tomorrow: {1}",
            d.Sub.Name, $"{d.Sub.Price.ToString("0.##", System.Globalization.CultureInfo.GetCultureInfo(Strings.Language == "tr" ? "tr-TR" : "en-US"))} {d.Sub.Currency}"))));
    }

    /// <summary>Every minute: one Windows notification for the to-dos whose reminder time has come, once each time.</summary>
    private void RemindOfTodos()
    {
        if (_paused) return; // shown once the fullscreen app ends
        var due = _todos.TakeDueReminders(DateTime.Now);
        if (due.Count > 0) _tray?.Notify(Strings.T("Reminder"), string.Join("\n", due.Select(t => t.Text)));
    }

    /// <summary>Every minute: one Windows notification for the calendar events starting soon (or today, all day).</summary>
    private void RemindOfEvents()
    {
        if (_paused) return; // shown once the fullscreen app ends, if the event hasn't started yet
        var due = _events.TakeDueReminders(DateTime.Now, _settings.EventRemind);
        if (due.Count > 0) _tray?.Notify(Strings.T("Coming up"), string.Join(Environment.NewLine, due.Select(d => d.DaysBefore switch
        {
            0 => d.Event.Start is null ? Strings.T("{0}: today", d.Event.Title) : $"{d.Event.Start} {d.Event.Title}",
            1 => Strings.T("{0}: tomorrow", d.Event.Title),
            var n => Strings.T("{0}: in {1} days", d.Event.Title, n),
        })));
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _statsTimer.Stop();
        _serverTimer.Stop();
        _financeTimer.Stop();
        _reminderTimer.Stop();
        _media.Stop();
        _mouse?.Dispose();
        _keyboard?.Dispose();
        _touchpad?.Dispose();
        _tray?.Dispose();
        _events.Dispose();
        _todos.Dispose();
        _plans.Dispose();
        _hydration.Dispose();
        _diet.Dispose();
        _subscriptions.Dispose();
        _music.Dispose();
        _finance.Dispose();
        Win32.UnregisterHotKey(_hwnd, HotkeyEditMode);
        Win32.UnregisterHotKey(_hwnd, HotkeyAssistant);
        _assistant?.Dispose();
    }
}
