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
    private readonly CustomCardStore _custom = new(Path.Combine(AppPaths.DataDir, "verti.db"));
    private CustomCard? _draftCard; // a card the assistant wrote, while the owner looks at its preview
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
    private readonly CommandRunner _commands;
    private HashSet<string> _shownCommands = []; // the command cards on the page on screen (the page says which)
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
        _commands = new CommandRunner((_, output) => Dispatcher.BeginInvoke(() => Post("commandOutput", output)));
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
        _assistant = new Verti.Assistant.AssistantService(settings, PostAssistant, work => Dispatcher.BeginInvoke(work));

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
            RunCommands();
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
            if (WallpaperHost.Lost(_hwnd) is { } why) PutBack(why);
            else
            {
                _putBacks = 0;
                KeepOnMonitor();
            }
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

    private int _putBacks; // in a row, without Verti having been in its place in between
    private DateTime _lastPutBack;

    /// <summary>
    /// Attached, but not showing (hidden, or under another layer of the desktop): takes its place below the icons
    /// again. If something keeps taking it back (another wallpaper program), tries once a minute, not every tick.
    /// </summary>
    private void PutBack(string why)
    {
        var now = DateTime.UtcNow;
        if (_putBacks >= 5 && now - _lastPutBack < TimeSpan.FromMinutes(1)) return;
        // In every build, once per time it happens: it says afterwards what had covered Verti.
        if (_putBacks == 0) ErrorLog.Write($"wallpaper not showing ({why}, {_attachMethod}); attaching again");
        _putBacks++;
        _lastPutBack = now;
        EnterWallpaperMode();
    }

    /// <summary>
    /// Follows the monitor when screens change under Verti: at login a second monitor can come up (or move) after
    /// Verti placed itself, which left it off its screen.
    /// </summary>
    private void KeepOnMonitor()
    {
        var monitor = MonitorService.Pick(_settings.MonitorId, _settings.MonitorDevice);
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

    private readonly List<DateTime> _pageReloads = [];

    /// <summary>
    /// The page's process crashed or hung, which would leave a blank wallpaper until Verti is restarted: load the
    /// page again, or start a fresh Verti when WebView2 itself is gone or the page keeps failing (3 times in a minute).
    /// </summary>
    private void OnPageProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        DebugLog.Write($"WebView2 process failed: {e.ProcessFailedKind}");
        switch (e.ProcessFailedKind)
        {
            case CoreWebView2ProcessFailedKind.BrowserProcessExited:
                Relaunch();
                break;
            case CoreWebView2ProcessFailedKind.RenderProcessExited:
            case CoreWebView2ProcessFailedKind.RenderProcessUnresponsive:
                var now = DateTime.UtcNow;
                _pageReloads.RemoveAll(t => now - t > TimeSpan.FromMinutes(1));
                _pageReloads.Add(now);
                if (_pageReloads.Count > 3) { Relaunch(); break; }
                try { Web.CoreWebView2.Reload(); }
                catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { Relaunch(); }
                break;
            // The GPU, utility and frame processes are started again by WebView2 itself.
        }
    }

    /// <summary>True while the layout hotkey can't be had at all (see <see cref="TakeHotkey"/>): the page says so in Settings.</summary>
    private bool _hotkeyRefused;

    private bool RegisterEditHotkey(uint modifiers, uint key)
    {
        var ok = TakeHotkey(HotkeyEditMode, modifiers, key, ToggleLayoutMode);
        _hotkeyRefused = !ok;
        return ok;
    }

    /// <summary>
    /// Makes a hotkey Verti's: registered with Windows, or, when Windows refuses (another program or Windows itself
    /// holds it; on the owner's PC that was Win + Shift + A), taken by the keyboard hook before that holder sees it.
    /// False only when neither can be had.
    /// </summary>
    private bool TakeHotkey(int id, uint modifiers, uint key, Action run)
    {
        ReleaseHotkey(id);
        if (Win32.RegisterHotKey(_hwnd, id, modifiers | Win32.MOD_NOREPEAT, key)) return true;
        if (_keyboard is null || !Hotkey.CanHook(modifiers, key)) return false;
        _keyboard.Hotkeys.Set(id, modifiers, key, run);
        ErrorLog.Write($"Windows refused the hotkey {Hotkey.Text(modifiers, key)}: the keyboard hook takes it instead");
        return true;
    }

    private void ReleaseHotkey(int id)
    {
        Win32.UnregisterHotKey(_hwnd, id);
        _keyboard?.Hotkeys.Clear(id);
    }

    /// <summary>
    /// A hotkey Windows refused at start-up used to fail without a word in a Release build (only DebugLog heard):
    /// the key then did nothing and nothing said why. Now it is logged in every build, and the owner is told once
    /// the tray icon is there (`TellRefusedHotkeys`).
    /// </summary>
    private readonly List<(string Hotkey, string Where)> _refusedAtStart = [];

    private void HotkeyRefused(string hotkey, string where)
    {
        ErrorLog.Write($"The hotkey {hotkey} ({where}) can't be had: Windows refused it and the keyboard hook can't take it");
        _refusedAtStart.Add((hotkey, where));
    }

    private void TellRefusedHotkeys()
    {
        foreach (var (hotkey, where) in _refusedAtStart)
            _tray?.Notify(Strings.T("{0} is taken by Windows or another app.", hotkey), Strings.T("Choose another shortcut in Settings, under {0}.", where));
        _refusedAtStart.Clear();
    }

    /// <summary>Swaps the layout hotkey; if Windows refuses the new one, the old one stays.</summary>
    private void SetHotkey(uint modifiers, uint key)
    {
        string? error = null;
        if (!Hotkey.IsValid(modifiers, key))
            error = Strings.T("Use Ctrl, Alt, Shift or Win with a letter, digit or F1–F12.");
        else
        {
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

        _keyboard = new DesktopKeyboard(OnKeyCommand); // before the hotkeys: it takes the ones Windows refuses
        if (!Hotkey.IsValid(_settings.HotkeyModifiers, _settings.HotkeyKey))
            (_settings.HotkeyModifiers, _settings.HotkeyKey) = (Hotkey.Win | Hotkey.Shift, 0x44);
        if (!RegisterEditHotkey(_settings.HotkeyModifiers, _settings.HotkeyKey))
            HotkeyRefused(Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey), Strings.T("Layout"));

        var monitor = MonitorService.Pick(_settings.MonitorId, _settings.MonitorDevice);
        // A choice from before ids: it is this screen from now on, whatever number Windows gives it.
        if (_settings.MonitorId is null && _settings.MonitorDevice == monitor.Device && monitor.Id != "")
        {
            _settings.MonitorId = monitor.Id;
            SettingsStore.Save(_settings);
        }
        UseMonitor(monitor);
        EnterWallpaperMode();
        _mouse = new DesktopMouseWatcher(_monitor, OnDesktopMouse);
        _touchpad = new TouchpadScroll(OnTouchpadScroll);
        _tray = NewTray();
        InitAssistant();
        TellRefusedHotkeys();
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
        _layoutPath = LayoutStore.PathFor(monitor.Id, monitor.Device, monitor.IsPortrait);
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
            $"window.vertiTheme = {JsonSerializer.Serialize(EffectiveTheme)}; window.vertiCustom = {JsonSerializer.Serialize(_settings.CustomThemes, Json)}; window.vertiLang = {JsonSerializer.Serialize(Strings.Language)};{(Features.CustomCards ? " window.vertiCustomCards = true;" : "")}");
    }

    /// <summary>A new language: the tray menu is made again and the page reloads in it (it asks for its data again).</summary>
    private async void ChangeLanguage()
    {
        _tray?.Dispose();
        _tray = NewTray();
        _float?.Close(); // made again, in the new language, when the panel next opens
        _float = null;
        await SetBootScriptAsync();
        Web.CoreWebView2.Reload();
    }

    private TrayIcon NewTray() =>
        new(Hotkey.Text(_settings.HotkeyModifiers, _settings.HotkeyKey), ToggleLayoutMode, OpenSettings, () => Application.Current.Shutdown());

    private async Task InitWebViewAsync()
    {
        var env = _env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(AppPaths.DataDir, "WebView2"));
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
        core.ProcessFailed += OnPageProcessFailed;
        core.AddWebResourceRequestedFilter(PhotoLibrary.Origin + "*", CoreWebView2WebResourceContext.All);
        core.AddWebResourceRequestedFilter(MusicLibrary.Origin + "*", CoreWebView2WebResourceContext.All);
        core.AddWebResourceRequestedFilter(CardBox.Origin + "*", CoreWebView2WebResourceContext.All);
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
        _float?.HidePanel(); // the page is above the other windows itself now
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

    // ---------- Messaging with the web UI ----------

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
        hotkeyRefused = _hotkeyRefused,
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

    /// <summary>
    /// Runs the commands of the command cards that are on screen and allowed on this PC, and stops the others:
    /// none while a fullscreen app runs.
    /// </summary>
    private void RunCommands() =>
        _commands.Set(_paused ? [] : _custom.Allowed().Where(c => _shownCommands.Contains(c.Id)).Select(c => (c.Id, c.Command, c.Every)));

    private void Post(string type, object? payload)
    {
        try
        {
            if (Web.CoreWebView2 is not { } core) return;
            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type, data = payload }, Json));
        }
        catch (InvalidOperationException) { } // WebView2 is gone (Explorer took the window down); a late reply has nowhere to go
    }

    /// <summary>Another device's changes were written here: show them.</summary>
    private void OnSyncedFromOtherDevice(HashSet<string> changed)
    {
        bool Setting(string name) => changed.Contains("settings:" + name);
        if (changed.Contains("plans") || changed.Contains("milestones")) Post("plans", new { items = _plans.All() });
        if (changed.Contains("subscriptions")) Post("subscriptions", _subscriptions.State());
        if (changed.Contains("custom_cards") || changed.Contains("custom_values")) Post("customCards", _custom.State(DateTime.Now));
        if (changed.Contains("custom_cards")) RunCommands(); // a command changed on another device stops until it is allowed here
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

    private void OnClosed(object? sender, EventArgs e)
    {
        _statsTimer.Stop();
        _serverTimer.Stop();
        _financeTimer.Stop();
        _reminderTimer.Stop();
        _media.Stop();
        _mouse?.Dispose();
        _keyboard?.Dispose();
        _float?.Close();
        _touchpad?.Dispose();
        _tray?.Dispose();
        _events.Dispose();
        _todos.Dispose();
        _plans.Dispose();
        _hydration.Dispose();
        _diet.Dispose();
        _subscriptions.Dispose();
        _commands.Dispose();
        _custom.Dispose();
        _music.Dispose();
        _finance.Dispose();
        Win32.UnregisterHotKey(_hwnd, HotkeyEditMode);
        Win32.UnregisterHotKey(_hwnd, HotkeyAssistant);
        _assistant?.Dispose();
    }
}
