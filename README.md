# Verti

A desktop dashboard and personal agenda that lives on your monitor like a live wallpaper. It sits behind the
desktop icons and stays usable there: click, scroll and type into it without lifting it above your windows.
Built for a vertical (portrait) monitor first; landscape screens get their own wide layout.

**Widgets:** clock (the time, the date, a greeting and what comes next), month calendar, today's agenda, this week, to-do list (with reminders), plans with milestones,
hydration (daily target, this week, a reminder to drink water), subscriptions (monthly total, what renews next, a reminder the day before), finance (currencies, gold, crypto and funds in TRY), diet (calories and macros by meal), astrology (the sky worked out on this PC), music (now playing from any player, your YouTube playlists and your own music folders), photo album, This PC (CPU, GPU, RAM, disks,
top processes) and Home server (via Glances, with Docker containers).

**Also:** Cream, Ember and Vice themes plus as many of your own as you like, Ember after sunset, your Windows wallpaper or a picture behind see-through cards, fonts of your choice, a clock card in three sizes (font, 12/24 h, date format), adjustable size, subtle animations (can be turned
off, pause while a game or video runs fullscreen), two-way Google Calendar and Google Tasks sync, English or Türkçe.

**New in 2.0:** pages and a card catalog, a voice assistant (speak or type, with a model you connect), sync between devices and a first-run setup. See **[docs/RELEASE-NOTES-2.0.md](docs/RELEASE-NOTES-2.0.md)**.

New to the code? Read **[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.

## Requirements

- Windows 11 (Windows 10 should work too)
- [.NET 10 SDK](https://dotnet.microsoft.com/download)
- WebView2 Runtime (already installed on Windows 11)

## Run

```powershell
dotnet run --project src/Verti.App
```

Or open `Verti.sln` in Visual Studio / Rider. For everyday use, make a release build:

```powershell
dotnet publish src/Verti.App -c Release -o "$env:LOCALAPPDATA\Programs\Verti"
```

To make the installer (`artifacts\Verti-Setup-<version>.exe`, per user, no admin rights; needs
[Inno Setup 6](https://jrsoftware.org/isinfo.php)): `powershell -ExecutionPolicy Bypass -File tools\make-installer.ps1`.
The installed Verti needs the .NET 10 Desktop Runtime; the installer says so when it is missing.

- **Layout mode** (move, resize, add and remove cards): **Win + Shift + D**, or tray icon → Edit layout. Done or the hotkey again to go back.
- **Settings:** the gear in the top-right corner, or double-click the tray icon.
- **Quit:** tray icon → Quit.

## Optional setup

- **Google Calendar / Tasks / YouTube:** Settings → Accounts → Add. Verti's OAuth client is built into the program.
  To build Verti yourself with it, put the client JSON (Google Cloud Console, type *Desktop app*, with the Calendar,
  Tasks and YouTube Data v3 APIs on) at `src/Verti.App/google-client.json` before building; git ignores it. Without
  it the build warns and Google sign-in is off. The tokens stay outside the repo.
- **Home server:** run [Glances](https://github.com/nicolargo/glances) in web mode (`glances -w`) on the server
  and enter its address in Settings → Layout and devices.

## Tests

```powershell
dotnet test
node tests/web/run.mjs
```

The first runs the host's tests (C#); the second runs the page's (layout and cards) in headless Edge, on a
portrait and a landscape screen and in Turkish. It needs Node.js, nothing else.

## Working on the UI in a browser

The web UI also runs without the host, with fake data:

```powershell
cd src/Verti.App/wwwroot
python -m http.server 5173
# open http://localhost:5173
```

## Project layout

```
src/Verti.App/
  App.xaml(.cs)            startup, single instance
  MainWindow.xaml(.cs)     WebView2 host, modes, mouse forwarding, messages to/from the UI
  Desktop/                 wallpaper attach, monitors, mouse/keyboard hooks, hotkey, tray icon
  Services/                settings, SQLite stores, Google, media, stats, home server, photos, language
  Native/Win32.cs          P/Invoke
  wwwroot/                 the dashboard UI (HTML/CSS/JS modules, fonts, Turkish texts)
tests/Verti.Tests/         xUnit tests (photo path guard, typing, events, safe saves)
tests/web/                 page tests: layout, cards, themes, language (node tests/web/run.mjs)
docs/HOW-IT-WORKS.md       a guided tour of the code
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE): free to use, change and share for personal and other noncommercial
purposes. Commercial use is not allowed without the author's permission.
