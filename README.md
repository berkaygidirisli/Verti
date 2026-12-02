# Verti

A desktop dashboard and personal agenda that lives on your monitor like a live wallpaper. It's built for a vertical (portrait) monitor first, with landscape support planned.

Widgets: clock, calendar, week schedule, to-do, plans, now playing (YouTube Music / Spotify), photo album, and live status for this PC and a home server.

## Status

Early skeleton. Working so far:

- WPF host with WebView2 that attaches behind the desktop icons on the portrait monitor
- **Win + Shift + D** toggles edit mode (a normal window you can click and type in)
- Cream and Ember themes, animation on/off, and your name in the greeting, all saved to `%AppData%\Verti\settings.json`
- Clock, month calendar, week strip, a working to-do list, and live CPU / RAM / disk meters

Everything else is a placeholder card. See `CLAUDE.md` for the roadmap.

## Requirements

- Windows 11 (Windows 10 should work too)
- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- WebView2 Runtime (already installed on Windows 11)

## Run

```powershell
dotnet run --project src/Verti.App
```

Or open `Verti.sln` in Visual Studio / Rider.

- **Edit mode:** Win + Shift + D, or the **Done** button in the banner to go back.
- **Settings:** gear icon, top-right (in edit mode).
- **Quit:** Settings → Quit Verti.

### Working on the UI in a browser

The web UI also runs without the host, using fake stats:

```powershell
cd src/Verti.App/wwwroot
python -m http.server 5173
# open http://localhost:5173
```

## Project layout

```
src/Verti.App/
  App.xaml(.cs)            startup, single instance
  MainWindow.xaml(.cs)     WebView2 host, modes, hotkey, messages to/from the UI
  Desktop/WallpaperHost.cs attach behind desktop icons (24H2 + classic strategies)
  Desktop/MonitorService.cs pick the portrait monitor
  Services/                settings, system stats
  Native/Win32.cs          P/Invoke
  wwwroot/                 the dashboard UI (HTML/CSS/JS modules)
```
