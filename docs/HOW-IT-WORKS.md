# How Verti works

A guided tour of the code for someone who knows C# (from Unity, say) but hasn't used WPF, WebView2, the Win32 API
or browser JavaScript before. Read it top to bottom once; after that, use it as a map.

- [1. The big picture](#1-the-big-picture)
- [2. Words you will meet](#2-words-you-will-meet)
- [3. What happens when Verti starts](#3-what-happens-when-verti-starts)
- [4. The bridge: how C# and the page talk](#4-the-bridge-how-c-and-the-page-talk)
- [5. One feature end to end: the to-do list](#5-one-feature-end-to-end-the-to-do-list)
- [6. Becoming a wallpaper](#6-becoming-a-wallpaper)
- [7. Using it under the desktop icons](#7-using-it-under-the-desktop-icons)
- [8. Layout mode](#8-layout-mode)
- [9. The host side, file by file](#9-the-host-side-file-by-file)
- [10. The page side, file by file](#10-the-page-side-file-by-file)
- [11. Where data lives](#11-where-data-lives)
- [12. What runs on a timer](#12-what-runs-on-a-timer)
- [13. How to…](#13-how-to)
- [14. The voice assistant](#14-the-voice-assistant)

---

## 1. The big picture

Verti is **one Windows program with two halves**:

```
┌──────────────────────────── Verti.exe (one process) ────────────────────────────┐
│                                                                                 │
│   C# host (WPF)                                   Web page (inside WebView2)    │
│   ─────────────                                   ──────────────────────────    │
│   • the window and where it sits                  • everything you see          │
│   • Windows APIs: monitors, mouse, keys,          • HTML = structure            │
│     hotkey, tray icon, start with Windows         • CSS  = look, themes         │
│   • data: SQLite, settings.json, files            • JS   = behaviour            │
│   • network: Google, YouTube, Glances             • no file or network access   │
│   • PC stats, media session, volume                 of its own                  │
│                                                                                 │
│                 ◄──── JSON messages { type, data } both ways ────►              │
└─────────────────────────────────────────────────────────────────────────────────┘
```

A Unity comparison: the **C# host is the engine** (it talks to the OS, owns the data, runs the timers) and the
**web page is the UI**, like a Canvas built in HTML instead of in the editor. They never call each other's
functions directly; they only send each other small JSON messages.

Why this split (decided at the start, see `CLAUDE.md`):

- Windows features (the desktop window tree, low-level hooks, media controls, hardware sensors) are easy from C#.
- Themes, animations and a layout that fits any screen are easy in HTML/CSS.
- The page also runs in a normal browser with fake data, which makes UI work fast (section 13).

---

## 2. Words you will meet

| Word | What it means here |
|---|---|
| **WPF** | Windows Presentation Foundation, .NET's desktop UI framework. Verti only uses it for one window (`MainWindow`) that holds the WebView2 control. `.xaml` files are its layout markup; `.xaml.cs` is the code behind it. |
| **WebView2** | Microsoft Edge's engine (Chromium) as a control you put in a window. It shows `wwwroot/index.html`. It runs in its own helper processes (`msedgewebview2.exe`), which is why you see those in Task Manager. |
| **Win32 API** | Windows' original C API (`user32.dll`, `kernel32.dll` …). Everything about windows, the mouse, keys and monitors lives there. |
| **P/Invoke** | How C# calls a C function in a Windows DLL: a `static extern` method with `[DllImport]`. All of them are in `Native/Win32.cs`. |
| **HWND** | A *window handle*, Windows' id for a window. In C# it's an `IntPtr`. Buttons, the desktop, the icon layer and WebView2's inner surface are all windows with HWNDs. |
| **Window message** (`WM_…`) | Windows tells a window things by sending it numbered messages: `WM_LBUTTONDOWN` (left press), `WM_CHAR` (a typed character), `WM_HOTKEY` … `PostMessage` puts one in a window's queue. |
| **Low-level hook** | A function Windows calls for *every* mouse or keyboard event on the whole system, before any window gets it. Verti uses one for the mouse and one for keys (section 7). |
| **Progman / WorkerW / SHELLDLL_DefView** | The window class names of Explorer's desktop: Progman is the desktop itself, SHELLDLL_DefView holds the icons, WorkerW is the layer the wallpaper is drawn on (section 6). |
| **Dispatcher / UI thread** | WPF's version of Unity's main thread: UI objects may only be touched from it. `Dispatcher.BeginInvoke(…)` queues work onto it from another thread. |
| **async / await** | Same as in modern Unity: `await` waits for slow work (network, disk) without freezing the UI thread. `async void` methods are "fire and forget". |
| **SMTC** | System Media Transport Controls: the Windows media session you see in the volume flyout. Verti reads "now playing" from it. |
| **DPAPI** | Windows' built-in encryption tied to your Windows user (`ProtectedData.Protect`). Google tokens and the Glances password are stored with it. |
| **SQLite** | A database in one file (`verti.db`), used through `Microsoft.Data.Sqlite`. |
| **ES module** | A JavaScript file that `import`s from and `export`s to other files. The page has no build step: the browser loads the `.js` files as they are. |
| **DOM** | The page's tree of HTML elements, which JS reads and changes (`document.getElementById`, `element.textContent = …`). |
| **CSS variable** | `--accent: #FF7A1A;` set once, used everywhere as `var(--accent)`. That's how themes work. |
| **Virtual host** | WebView2 serves the `wwwroot` folder as `https://verti.local/…`, as if it were a website. Photos are served as `https://photos.verti.local/…` by C# code (section 9). |

---

## 3. What happens when Verti starts

Follow along in the files named on each step.

**In C#**

1. **`App.xaml.cs` → `OnStartup`.** This is `Main`, more or less. It takes a named `Mutex` so only one Verti can
   run (a second copy quits at once), loads `settings.json` (`SettingsStore.Load`), refreshes the start-with-Windows
   registry entry, and creates `MainWindow`.
2. **`MainWindow` constructor.** Sets the window's background to the theme color (so there's no white flash),
   and creates the services: the three SQLite stores, `GoogleSync`, `MediaService`, `YouTubeLibrary`,
   and the two timers (stats every 2 s, home server every 5 s).
3. **`OnSourceInitialized`.** WPF calls this once the real Win32 window exists, so we have an HWND. It:
   - adds `WndProc`, our handler for raw window messages (the hotkey arrives here as `WM_HOTKEY`);
   - registers the layout hotkey (`RegisterHotKey`, default Win + Shift + D);
   - picks the monitor (`MonitorService.Pick`: the saved one, else the first portrait one, else the main one);
   - **attaches the window behind the desktop icons** (`EnterWallpaperMode` → `WallpaperHost.Attach`, section 6);
   - starts the mouse and keyboard hooks (`DesktopMouseWatcher`, `DesktopKeyboard`) and the tray icon.
4. **`Loaded` → `InitWebViewAsync`.** Starts WebView2, maps `wwwroot` to `https://verti.local/`, hooks up
   `OnWebMessage` (messages from the page) and `OnPhotoRequested` (photo requests), injects a tiny *boot script*
   that tells the page the theme and language before it draws, and navigates to `https://verti.local/index.html`.
   SmartScreen (the reputation check) is off: it held every page load about 2 s for our made-up address, and Verti
   only loads its own files. Then it starts the timers and the media session.

**In the page**

5. **`index.html`** is loaded. All cards, the settings drawer and the dialogs are already in the HTML; JS only
   fills them. The last line loads `js/app.js` as a module.
6. **`js/app.js`** imports every other module, translates the fixed texts if the language is Turkish
   (`translatePage`), starts each widget (`initTodo()`, `initCalendar()` …) and finally sends **`ready`**.
7. **Back in C#, `OnWebMessage` → `case "ready"`** answers with `settings`, `mode`, `stats`, `layout`, `google`,
   the media state and the server state. Each widget asks for its own data too (`getTodos`, `getEvents`,
   `getPlans`, `getPhotos` …).

From then on everything is driven by messages and timers.

---

## 4. The bridge: how C# and the page talk

Every message, in both directions, is JSON shaped like `{ "type": "…", "data": { … } }`.
The full list of types is in `CLAUDE.md` under *Host ↔ UI message protocol*.

**Page → C#** (`wwwroot/js/bridge.js`)

```js
bridge.send('saveTodo', { id, text, done });        // calls window.chrome.webview.postMessage(...)
```

WebView2 raises `CoreWebView2.WebMessageReceived` in C#, which lands in `MainWindow.OnWebMessage`: one big
`switch (type)`. Each case **checks the data before using it** (right kind of value, right length), because
the page is treated as untrusted input:

```csharp
case "saveTodo" when data.ValueKind == JsonValueKind.Object:
    if (TodoStore.TryParse(data, out var todo)) { _todos.Save(todo); _google.LocalChanged(); }
    break;
```

**C# → page** (`MainWindow.Post`)

```csharp
Post("todos", new { items = _todos.All() });         // serialized to JSON, sent with PostWebMessageAsJson
```

The page side registers listeners by type:

```js
bridge.on('todos', ({ items }) => { todos = items; render(); });
```

Think of it like Unity events with a string name: `bridge.on(type, handler)` subscribes, `Post(type, data)` raises.

**Without the host** (opened in a normal browser), `window.chrome.webview` doesn't exist, so `bridge.isHosted` is
`false` and `send` does nothing. Widgets check `isHosted` and use `localStorage` or mock data instead.

---

## 5. One feature end to end: the to-do list

You type "Buy milk" and press Enter.

1. **Page** (`js/widgets/todo.js`): the form's `submit` listener runs `add(text)`, which makes
   `{ id: crypto.randomUUID(), text, done: false }`, puts it in the local `todos` array, draws the list again
   (`render`) and sends `saveTodo`. The page draws first and doesn't wait for C#.
2. **Host** (`MainWindow.OnWebMessage`): `TodoStore.TryParse` checks the id and trims the text to 1–500 chars.
   `TodoStore.Save` runs an `INSERT … ON CONFLICT DO UPDATE` (insert or update in one statement) and adds 1 to
   the row's `dirty` counter, which means "changed here, Google doesn't know yet".
3. **Host**: `_google.LocalChanged()` starts a 3-second timer, so several quick edits sync in one go.
4. **Google sync** (`Services/GoogleSync.cs`, if an account is signed in): pushes the dirty rows to Google Tasks,
   then pulls Google's list, then sends `todos` to the page so it shows the merged list.
5. **Page**: `bridge.on('todos', …)` replaces the array and draws again.

Every data feature (events, plans) follows this same pattern: **page draws → sends → host validates and stores →
host may send the fresh list back.**

---

## 6. Becoming a wallpaper

Windows' desktop is a few windows stacked on top of each other. On Windows 11 24H2 and later it looks like this:

```
Progman (the desktop)
 ├─ SHELLDLL_DefView   ← the icons (on top)
 ├─ Verti's window     ← we put ourselves here
 └─ WorkerW            ← the normal wallpaper (at the back)
```

`Desktop/WallpaperHost.cs` → `Attach`:

1. Sends Progman an undocumented message (`0x052C`) that asks Explorer to create the WorkerW layer. Every
   wallpaper app (Wallpaper Engine, Lively) does this.
2. **24H2+**: makes our window a *child* of Progman (`SetParent`) and orders it just below the icon layer
   (`SetWindowPos(hwnd, defView, …)`).
3. **Older Windows**: finds the separate top-level WorkerW behind the icons and becomes its child instead.
4. If both fail, `MainWindow` falls back to a normal window kept at the bottom of all windows.

Since our window is a child of Explorer's, **when Explorer restarts our window can be destroyed with it**.
Every 2 seconds `MainWindow.ReattachIfLost` checks that our parent still exists. If it's gone, it attaches again,
or starts a fresh Verti (`Relaunch`) if WebView2 died with it. A parent alone doesn't mean Verti shows: at login
and when a monitor comes back on, Explorer lays the desktop out again, so the same tick checks that the window is
visible and that no other layer of the desktop sits between it and the icons (`WallpaperHost.Lost`), and attaches
again if not (`PutBack`, which writes the reason to `error.log`). `KeepOnMonitor` in the same tick moves Verti back
if monitors changed (for example a second screen coming up late at login). It also checks the page fills the
window: WPF keeps its content within the largest window size Windows last reported, and a report from while the
portrait monitor slept once left the page 1100 px tall; `LiftSizeCap` sends a fresh one.

Positions are in **physical pixels**: `app.manifest` turns on *PerMonitorV2* DPI awareness, so Windows doesn't
scale our coordinates.

**Size** (Settings → Appearance) is WebView2's `ZoomFactor`, on top of Windows' own display scaling: 80% shows
more on a small laptop screen. Chromium counts the zoom in `devicePixelRatio`, so the page's pixel maths (hover,
wheel) needs no change. Ctrl + wheel zoom is turned off so only the setting changes it.

---

## 7. Using it under the desktop icons

The icon layer sits **above** Verti and takes every click and key. So Verti listens to the whole system's input
and hands over what's meant for it.

**Mouse** (`Desktop/DesktopMouseWatcher.cs` + `MainWindow.OnDesktopMouse`)

- A low-level mouse hook runs on **its own thread**, because Windows drops a hook that answers too slowly.
  It only checks "is the pointer over Verti's monitor?" and queues the event onto the UI thread. Moves are passed
  on at most about 60 times a second (always ending with the latest point): a 1000 Hz gaming mouse would otherwise
  cost two-thirds of a CPU core.
- `OnDesktopMouse` asks `WallpaperHost.IsDesktopAt(p)`: is there an empty desktop under the pointer, rather than
  another window? If yes, it **posts** the mouse message to WebView2's inner window
  (`Chrome_RenderWidgetHostHWND`), so Chromium thinks it was clicked.
- A press waits **60 ms** first. If Explorer selected an icon with that click, the press is dropped, so clicking
  an icon never also clicks a card under it. It is also dropped unless something clickable is under it (a button,
  a field, a calendar day: the host asks the page's `vertiClickable`): a press Chromium gets takes the mouse from
  Explorer, which would end the selection box you draw by holding the button on empty space.
- **Wheel and hover** can't be posted (Chromium sends a posted wheel to the window under the cursor, which is the
  icon layer, and Windows ends hover right away). So the host sends `wheel` and `pointer` messages instead, and
  `app.js` scrolls the element under that point or adds a `.hovered` class, which the CSS treats like `:hover`.
- A **precision touchpad**'s two-finger scroll never reaches the mouse hook: Windows gives it only to the window
  under the pointer. `Desktop/TouchpadScroll.cs` reads the touchpad itself as raw input (its HID finger reports, in
  the background), follows the two fingers and sends their movement on as wheel turns (one axis per gesture, in the
  direction of Windows' touchpad setting, no inertia), which then go the same way as the mouse wheel.
- A drag on empty desktop (Explorer's selection box for icons) also reaches the page as a press and moves. So the
  page's text can't be selected (`user-select: none` in `app.css`); text fields still can.

**Keyboard** (`Desktop/DesktopKeyboard.cs`)

- When a Verti text field gets focus, the page sends `keyboard { active: true }`.
- While that's on **and** the desktop is the active window, a low-level keyboard hook (again on its own thread)
  takes the keys. It turns each one into text with `ToUnicodeEx` in your **current keyboard layout** (so Turkish Q
  gives ğ, ş, ı …), posts the characters as `WM_CHAR`, and returns `1` so the desktop doesn't get the key.
- **Accent (dead) keys** such as `^` on Turkish Q are remembered and combined with the next key (`Compose`: ^ + a = â).
- **Ctrl shortcuts** (A, C, X, V, Z, Y) can't be posted in a way Chromium understands, so they go to the page as
  `keyCommand`, and the page does the copy, paste or undo itself (the clipboard goes through the host).
- Win and Alt shortcuts are left alone. A click anywhere outside Verti sends `blurField`, which ends typing.

---

## 8. Layout mode

The hotkey (Win + Shift + D, changeable in Settings) arrives as `WM_HOTKEY` in `MainWindow.WndProc` →
`ToggleLayoutMode`. `EnterEditMode` detaches the window from the desktop (`WallpaperHost.Detach`) and makes it a
normal topmost window, so it gets the mouse directly. The page gets `mode { edit: true }` and shows the banner,
drag handles and resize corners (`js/layout.js`). **Done** or the hotkey again re-attaches it.

`js/layout.js` keeps the cards on a grid of **tiles**: of the columns and blocks that fit the screen it takes the
ones whose 1 × 1 tile comes closest to **232 × 168 CSS px** (`gridFor`), the tile the cards are drawn for, and the
tiles take the whole screen less a 28 px edge (`--edge`), so no room is lost to margins. A tile that comes out a
little smaller or bigger scales its card's contents with it (`--tile-zoom`, 88% to 125%, CSS `zoom` on `.card`).
Windows scaling and Verti's Size zoom the page, so they zoom the cards with their content: zoomed in, fewer cards
fit; zoomed out, more do. Each card is `{ id, x, y, w, h }` in grid units (columns, and rows of which 6 make a block;
a row gap is two rows), and the last block ends at the bottom of the screen: the cards and layout mode's tiles fill it. The cards
are spread over **pages**, each with its own arrangement; a card is on one page at most, while the clock can be on
any. The pages go to the host as `saveLayout { page, grid, pages }` (`grid` is `{ cols, row }`, the
grid it was made on), which stores them **per monitor
and orientation**. If no saved layout exists, a default is made for the grid at hand (`defaultPages`): `TALL` for portrait,
`WIDE` for landscape. Page 1 is the day (clock, Agenda, week, to-do, calendar, music, photos); the goals, trackers
and machines start on page 2, so every card is on a page and none waits in the catalog. Cards then step up a size
while their page's cards still fit. Only a screen so big that page 1 would keep an empty block gets them all on page 1. A file from before pages (one list) becomes page 1.

× takes a card off its page, back into the **catalog** (the banner's "Add card", grouped by category). A card added
from the catalog goes into free space on the page on screen, at the size it comes in at; with no room, a new page is made for
it. A page whose last item is removed goes away. Pages turn only when the owner turns them: the edge buttons (they
fade in near the screen's sides), the dots at the bottom, the wheel over empty space (over a card it scrolls the
card), or a sideways wheel or touchpad swipe anywhere (`WM_MOUSEHWHEEL`, which the host forwards as `wheel` with
`horizontal`). One gesture turns one page: after a turn, the wheel has to rest 300 ms. A turn slides: the page on screen slides out
and fades (150 ms), the new one slides in from the side it is on (220 ms); the dots change at once. With animations
off it just swaps. The YouTube player pauses
when its card isn't on screen (YouTube's player must stay visible). My music keeps playing: its `<audio>` element
lives outside the card. YouTube and My music pause each other, and My music picks up its last song, paused, after a restart. Its library is a playlist by default (every song in one list, newest added first; also by title, artist,
album or year), or grouped by artist, album, genre or folder; the host reads genre and year with the other tags.

Each card has a few **sizes** (`PRESETS`: columns × blocks, a block being 6 rows, 160 px; e.g. Plans 1 × 1, 1 × 2,
2 × 2, 2 × 4), and resizing snaps to the nearest one (Shift + arrows step through them); each size is drawn to be
filled. The clock is a card like the others (since 2026-12-17; before, the clock, date and greeting were free-size
items, and a saved page's three become one clock card over the room they took): 1 × 1 the time, 2 × 1 the time with
the weekday and date beside it, 2 × 2 the time, date, greeting and the Next line. A move
or resize that would push a card past the bottom is refused: the drop hint says "Doesn't fit" and the card goes back
on release. A saved layout that breaks these rules is fixed when it loads (`toScreen`): each card at its nearest
size, its gaps closed if it is too tall, then the biggest cards in the overflowing columns stepped down a size; what
still doesn't fit goes onto pages after it (`spill`). A layout saved on another grid (another Size, scaling or
monitor; a file without `grid` is from the old 4-column grid with 64 rows tall or 37 wide) is scaled to this one:
columns by their count, rows by their height. When the grid changes while Verti runs (the Size setting, Windows
scaling, the taskbar), the layout is fitted again from the arrangement as loaded or last saved, without saving, so
going back brings it back. A layout arranged on another grid is saved for that grid, next to the others (`others` in the file, up to 5), so the laptop at Size 70% and at 100% each keep their own. The cards on them are always those of the last saved one (`sameCards`): a card added at 70% shows up at 100% too, in that arrangement's free space or on a new page. In layout mode the grid is drawn smaller under the banner (a CSS `scale`), so the cards
keep their sizes. A card the saved layout doesn't have
yet (a new card in a new version; only for files from before pages) comes in at its catalog size in the first free
spot, or waits in the catalog.

With **snapping** on (Settings → Layout, `snapCards`, off by default), cards float up to fill gaps; off, a card stays where it is dropped, and one dropped onto others pushes only those down (`compact`).

A card is dragged by its header or the grip bar at its top (shown in layout mode); the clock, which has no header,
anywhere on it. While a card is dragged the
other cards glide out of its way (each move is animated from the old spot to the new one, a FLIP); on drop the
dragged card glides into its slot. Leaving layout mode while a card is held (`endDrag`, called from `setMode`) puts it back where and how it was.

---

## 9. The host side, file by file

All under `src/Verti.App/`.

| File | Job |
|---|---|
| `App.xaml.cs` | Start-up, single instance, restart after Explorer crashes. |
| `MainWindow.xaml.cs` | The heart: WebView2 setup, wallpaper/layout modes, settings, the timers. The same class goes on in the files below. |
| `MainWindow.Input.cs` | As wallpaper: the mouse, wheel, touchpad and keys over Verti handed to WebView2. |
| `MainWindow.Messages.cs` | The page's messages: the `switch` that checks and answers each one. |
| `MainWindow.Cards.cs` | Photos and music served, prices and the server polled, the reminders. |
| `MainWindow.Assistant.cs` | The assistant's hotkey, messages and settings. |
| `Native/Win32.cs` | Every Win32 function, struct and constant Verti uses (P/Invoke). |
| **Desktop/** | |
| `WallpaperHost.cs` | Attach behind the icons, detach, "is the desktop under this point?". |
| `MonitorService.cs` | Lists monitors and picks one. |
| `DesktopMouseWatcher.cs` | Low-level mouse hook thread. |
| `DesktopKeyboard.cs` | Low-level keyboard hook thread: keys → characters, accents, Ctrl shortcuts. |
| `Hotkey.cs` | Which hotkeys are allowed, and their readable name ("Win + Shift + D"). |
| `TrayIcon.cs` | The notification-area icon and its menu (WinForms `NotifyIcon`). |
| **Services/** | |
| `SettingsStore.cs` | `AppSettings` (every setting) ↔ `%AppData%\Verti\settings.json`. Also `AppPaths.DataDir`, and `WriteSafely`: writes a temp file, flushes it to the disk, then swaps it in, so a crash mid-save never leaves an empty file. |
| `EventStore.cs`, `TodoStore.cs`, `PlanStore.cs` | SQLite tables for events, to-dos and plans, plus `TryParse` checks for messages from the page. `SqliteSchema.cs` adds the sync columns. `EventStore.TakeDueReminders` and `TodoStore.TakeDueReminders` give the one-minute timer the event and to-do reminders that are due and not yet shown. |
| `HydrationStore.cs` | The `drinks` table (one row per drink, local time), today and this week's totals for the `hydration` message, the goal's checks (kept in settings.json), and `ReminderDue`: `MainWindow` asks it every minute and shows the tray icon's notification. |
| `CustomCardStore.cs` | The owner's own cards: `custom_cards` (a recipe each: name, view and what the view needs; checked by `TryParse`, at most 50) and `custom_values` (one number per card and day). `State` is the `customCards` message: every recipe with its days of the last 400. Both tables carry between devices. |
| `CommandRunner.cs` | Runs the command cards' commands (`CommandRunner`: one job per card, through `cmd.exe`, output read as it comes, stopped with its child processes) and keeps what they wrote (`TermBuffer`: the last 200 lines, control codes dropped, a clear-screen starts anew). `MainWindow.RunCommands` decides which run: allowed by the owner on this PC (`CustomCardStore.Allow`, asked in a Windows dialog), on the page on screen, no fullscreen app. |
| `SubscriptionStore.cs` | The `subscriptions` table (price in cents), the `subscriptions` message, `Next` (the next renewal from the first payment and the period) and `TakeDueReminders`, which the same one-minute timer asks for the renewals of today and tomorrow not yet reminded of. |
| `FinanceStore.cs` | The finance card's tables (`finance_items`, `finance_holdings`, `finance_prices`: one price per item and day) and the checks on what the page sends. |
| `DietStore.cs` | The diet card's tables (`foods`, `diet_entries`: each entry keeps the values it was saved with) and the checks on what the page sends. |
| `FoodSearch.cs` | Open Food Facts: product search by name (their search service) and a product's values by barcode. |
| `FinanceService.cs` | Fetches prices in TRY: Truncgil (currencies, gold), CoinGecko (crypto prices, a coin's past year, coin search). |
| `GoogleAuth.cs` | Google sign-in in your browser (OAuth), tokens encrypted with DPAPI. |
| `GoogleSync.cs` | Two-way sync: push local changes (`dirty` > 0), then pull Google's copy. A local edit not pushed yet wins. |
| `DeviceSync.cs`, `DeviceSyncData.cs` | Sync between devices: each device's settings and card data as records in its own file in Google Drive's hidden app folder; the newest change of each record wins. Layouts stay with each screen. |
| `YouTubeLibrary.cs` | Your YouTube playlists for the music card's YouTube tab, and the video ids of the one you pick (the embedded player can't open private playlists itself). |
| `MediaService.cs` | Now playing from the Windows media session; play/pause/next/shuffle/repeat. |
| `AppVolume.cs` | The playing app's volume in the Windows mixer (Core Audio COM interfaces). |
| `SystemStatsService.cs` | CPU, RAM, disks, top processes; GPU and temperatures via LibreHardwareMonitorLib. |
| `HomeServerService.cs` | Reads the home server from Glances' REST API (v4, or v3). |
| `FolderFiles.cs` | Lists the files of chosen folders and resolves `<origin><folder>/<path>` to a file, **only inside a chosen folder**. Used by the photos and the music. |
| `PhotoLibrary.cs` | Lists photos and resolves `https://photos.verti.local/<folder>/<path>` to an image. |
| `MusicLibrary.cs` | Lists the music folders' songs with their tags (kept in the `tracks` table), and serves `https://music.verti.local/<folder>/<path>` in byte ranges, and each song's cover under `…/art/`. |
| `LayoutStore.cs` | Saves/loads each layout file. |
| `Strings.cs` | Host-side translation (`Strings.T("…")`), from the same `tr.json` as the page. |
| `SunTimes.cs` | Sunrise/sunset for "Ember after sunset". |
| `DesktopWallpaper.cs` | Which picture Windows shows on Verti's monitor and how it is fitted (the shell's `IDesktopWallpaper` COM interface), for the "Windows wallpaper" background. The 2 s tick notices a new one. |
| `Startup.cs` | The `HKCU\…\Run` registry value for start with Windows. |
| `ErrorLog.cs` | Every build: unexpected errors to `%AppData%\Verti\error.log`. `App.xaml.cs` catches them, logs them and keeps Verti running. |
| `DebugLog.cs` | Debug builds only: lines to `%AppData%\Verti\debug.log`. |
| `MainWindow.Assistant.cs` | The assistant's half of `MainWindow`: its hotkey (id 2), its settings in the `settings` message, and every assistant message from the page, checked before use (`ParseTools` checks the actions the page offers). |
| **Assistant/** | The voice assistant (section 14). |
| `AssistantService.cs` | Runs a request: mic → `Utterance` → Whisper → the AI model, with the page's actions as tools → the reply on screen and spoken. Also the wake word, model downloads, and unloading the models after 10 idle minutes. |
| `Microphone.cs` | `Microphone` (16 kHz mono through NAudio, shared by the wake word and a request) and `Utterance` (records until a pause, up to 15 s). |
| `SpeechToText.cs` | Whisper.net: samples → text, in English, Turkish or either; drops Whisper's made-up lines on silence. |
| `WakeWord.cs` | openWakeWord through ONNX Runtime: mel spectrogram → speech embedding → the word's score, 80 ms at a time. |
| `Chat.cs` | What every AI model gives (`IChatModel`), and `Agent.Run`: ask, run the actions it calls, give back their results, up to 6 rounds. |
| `OpenAiModel.cs`, `ClaudeModel.cs` | The AI model the owner connects (Verti runs none itself): any OpenAI-compatible API over HTTP (OpenAI, Gemini, OpenRouter, Ollama, LM Studio, an own server or agent); the Claude API through Anthropic's C# SDK. |
| `ModelFiles.cs` | The files the assistant downloads (Whisper, the wake word's, the Piper voices, which come as `.tar.bz2` and are unpacked), into `%LocalAppData%\Verti\models`, resuming a cut or stopped download. Each link names one fixed version, and a finished download is kept only if its size and SHA-256 are the ones written there; otherwise it is deleted unopened (Settings → Assistant has a Stop button per running download). |
| `ApiKeys.cs` | The server's and Claude's API keys, DPAPI-encrypted. |
| `Voice.cs` | Reads the reply aloud in its own language: a Piper voice (sherpa-onnx, offline) or a Windows voice, through a `MediaPlayer`; drops Markdown's marks first. |
| `assistant/GUIDE.md` | Not code: what the AI model is told about Verti and its rules, at the top of every request. Edit it to change how the assistant behaves. |

---

## 10. The page side, file by file

All under `src/Verti.App/wwwroot/`.

| File | Job |
|---|---|
| `index.html` | The whole page's structure: the layout banner, the grid of `<article class="card" data-widget="…">`, the settings drawer (tabs: Appearance, Clock and date, Cards, Layout, Assistant, General), the dialogs. Its first `<meta>` is the content security policy: what the page may load and from where (own files, YouTube's player, the place search, the host's photo and music addresses); everything else, inline scripts and styles included, is refused. |
| `css/app.css` | All styles. Colors are only ever `var(--token)`. `body.no-anim` turns all animation off. |
| `js/app.js` | Wiring: applies settings, opens/closes Settings, layout mode, hover/wheel/keyboard glue, starts every widget, sends `ready`. |
| `js/bridge.js` | `send`, `on`, `isHosted` (section 4). |
| `js/themes.js` | Cream, Ember and Vice colors, plus the owner's own themes by id (`setCustomThemes`); `applyTheme` sets them as CSS variables. `theme-editor.js` edits the colors of the own theme on screen. |
| `js/layout.js` | The grid, default layouts, pages, the catalog, drag/resize/remove in layout mode. Each card's size goes to `app.css` as `data-cols` and `data-blocks`, so each size can be drawn to fill it; the clock card's digits grow with it (CSS container units `cqh`/`cqw`), and it leaves out its Next line when the Agenda card is on the same page (`next-elsewhere`). A card in the top-right corner keeps its text clear of the Settings button. |
| `js/sky.js` + `js/vendor/astronomy.js` | The astrology card's sky: signs of the Sun, Moon and planets, the Moon's phase, retrogrades, the coming new and full moons and eclipses, and a birth date's sun sign. The maths is Astronomy Engine (MIT, its license at the top of the file), copied in as is. |
| `js/tools.js` | The assistant's actions: `defineTools(card, [...])` (each widget file declares its own), `toolSpecs()` (their JSON Schema for the model), `runTool` (checks the arguments, then runs the action), `findOne` (finds an item by id or by words, Turkish letters folded). |
| `js/markdown.js` | A small Markdown reader for the assistant's replies (lists, bold, code); it builds elements, never HTML. |
| `js/assistant.js` | The mic button, the assistant panel (its bars, what was heard, the reply, what was done, Undo, a typed request) and Settings → Assistant. Runs each `assistantCall` with `runTool` and sends back `assistantResult`. |
| `js/i18n.js` + `i18n/tr.json` | `t('English text')` returns the Turkish text when the language is Turkish. |
| `js/events.js`, `event-editor.js` | Calendar events: loading ranges, the editor dialog (adding from "+ Add" or a double-clicked day, and editing). |
| `js/accounts.js` | Settings → Accounts (Google). |
| `js/setup.js` | The first-run setup: one question a screen (language, name, theme, interests, cards, place and birth date, folders and accounts; the last only when a card picked needs one), then a screen that says what was made or changed, how to turn pages and the layout hotkey. It opens by itself while the host's `setupDone` is false (a new install), in layout mode's window (above other windows, its banner and card handles hidden), with the default layout's interests ticked; and from Settings → General ("Run setup again"), with the cards on the pages now ticked; its last screen lists the cards it will add and take off, and "Update my pages" does only that (`layout.js`'s `updateCards`: unticked cards go back to the catalog, an emptied page goes away, the rest keep their places, new cards go in as below, from page 1). However it closes, a new install's counts as done (`setupDone: true`). Its progress is kept in localStorage (`verti.setup`), so the reload a new language causes carries on. A new install's Finish builds the pages with `layout.js`'s `buildLayout`: the clock where the default has it, then each card picked, in catalog order, at its default size in the first free spot (at its smallest if only that fits), a new page when one is full. |
| `js/places.js` | The city search (Open-Meteo, only the typed text is sent) of the astrology card and the setup. |
| `js/fill.js`, `js/marquee.js` | Small helpers: animated bar width; scrolling text that's too long. |
| `js/youtube-frame.js` | YouTube's embedded player as a frame driven with `postMessage` (commands out, state and events in). Verti doesn't load YouTube's own player script, which would run inside Verti's page with everything the page may do. |
| `js/box.js`, `kit/` | Cards the assistant builds (custom cards with view `app`) are code, so they never run in the page: `box.js` puts each in a sandboxed frame showing `kit/box.html` from the host's address for cards (`Services/CardBox.cs`), and talks to it in window messages. `kit/kit.js` is all the card has (`verti`: its room, theme, size, saved data, a picture loop); `kit/kit.css` makes it look like Verti. CLAUDE.md, "Cards the assistant builds", has the rules. |
| `js/widgets/*.js` | One file per card: `clock`, `calendar`, `todo`, `plans`, `hydration`, `custom` (the owner's own cards: views drawn from a recipe, among them a command's output and the braille animations of `js/braille.js`, which the page draws itself, the "New card" form, registered with `layout.js`'s `registerCard` when their recipes arrive), `diet`, `subscriptions`, `finance`, `astrology`, `music`, `youtube`, `local-music` (My music), `photos`, `stats` (This PC), `server`. |

**How a widget is written.** Each one exports an `init…()` that finds its elements by id, adds event listeners,
subscribes with `bridge.on(…)` and asks the host for its data. Drawing is plain DOM work: build elements with
`document.createElement`, set `textContent` (never HTML from data, so a song or event title can't inject code), and
replace the list with `replaceChildren(...)`.

**Themes.** `applyTheme('ember')` does `document.documentElement.style.setProperty('--accent', '#FF7A1A')` and so
on for each token. The CSS only uses the variables, so the whole page recolors at once.

**Animations** only move `transform`, `opacity` and bar widths (cheap for the GPU, since it runs all day), and
stop with `body.no-anim`, with reduce-motion (if that setting is on), or with the `paused` message while a
fullscreen game or video runs.

---

## 11. Where data lives

Everything is in `%AppData%\Verti\` (type it into Explorer's address bar). None of it is in git.

| Path | What |
|---|---|
| `settings.json` | All settings (theme, language, monitor, server address, photo folders, Google account list …). |
| `verti.db` | SQLite: `events`, `todos`, `plans`, `milestones`. |
| `layouts\<monitor>-<orientation>.json` | One saved layout per monitor and orientation, named after the monitor's model and connector (not its `DISPLAYn` number, which Windows can change at a restart). |
| `google\` | Google tokens, encrypted for your Windows user. |
| `google-client.json` | Optional: a Google OAuth client that overrides the one built into Verti. |
| `device-sync-<account>.json` | Sync between devices: this device's id and its copy of the synced records, one file per Google account (named by a hash of the email), so switching accounts and back doesn't start over. Daily rows (drinks, diet entries, prices) older than 400 days are no longer synced; they stay in `verti.db`. Delete a file to start over for that account (the other devices' data comes back on the next sync). An older Verti's single `device-sync.json` moves into its account's file. |
| `glances.pwd` | The Glances password, encrypted. |
| `assistant-openai.key`, `assistant-claude.key` | The assistant's API keys, encrypted. |
| `%LocalAppData%\Verti\models\` | The assistant's downloaded models (Whisper, the built-in AI model, the wake word). Delete a file to download it again. |
| `WebView2\` | WebView2's own cache and `localStorage`. |
| `error.log` | Unexpected errors, if any. Look here first if Verti misbehaves. |
| `debug.log` | Debug builds only. |

---

## 12. What runs on a timer

| Every | What | Where |
|---|---|---|
| 2 s | PC stats → `stats`; day/night switch; fullscreen check → `paused`; is the wallpaper still attached, still on its monitor? | `MainWindow.OnTick` |
| 5 s | Home server → `server` (if an address is set, and not paused) | `_serverTimer` → `PollServer` |
| 3 s | Media volume check (the mixer raises no event) | `MediaService` |
| 5 min (and 3 s after an edit) | Google sync | `GoogleSync` |
| 5 min (and 5 s after an edit) | Sync between devices (when on) | `DeviceSync` |
| 1 min | Clock text; at midnight the calendar moves on | `js/widgets/clock.js` |
| 30 s | Next photo (shown whole over a blurred copy when filling the card would crop more than a quarter) | `js/widgets/photos.js` |

Media changes (new song, play/pause) don't poll: Windows raises events and `MediaService` reacts. Events that come
in a burst (a song change raises several) are answered by one read 80 ms later; a position event reads only the
position, not the title and art again. `Stop()` (on closing) lets go of every session it listened to.

---

## 13. How to…

**Run it**

```powershell
dotnet build src/Verti.App
dotnet run --project src/Verti.App
```

The `wwwroot` files are copied next to the exe when you build, so **rebuild after changing HTML/CSS/JS**.
Quit the running Verti first (tray → Quit), or the build can't replace the exe.

**Run the tests** (`tests/Verti.Tests`, xUnit): they check the photo path guard, accent keys, event parsing,
Google pull rules and safe saves.

```powershell
dotnet test
```

A test is a method marked `[Fact]` (or `[Theory]` with `[InlineData]` rows for several inputs) that calls the
real code and checks the result with `Assert`. If you change one of those areas, run them; add a case when you fix
a bug there.

**Run the page tests** (`tests/web`): the layout (saved layouts, size limits, snapping, hiding, dragging, resizing,
leaving layout mode mid-drag), every card, themes, the clock formats, Settings tabs and Turkish.

```powershell
node tests/web/run.mjs
```

`run.mjs` serves `wwwroot` and `tests/web`, opens `tests/web/index.html` in headless Edge at 1080 × 1920, at
1920 × 1080 and in Turkish, and prints what failed. That page (`harness.js`) puts a fake host where WebView2 puts
`window.chrome.webview`, loads the real `index.html` and `app.js`, then runs `layout.test.js`, `cards.test.js` and
`general.test.js`. A test sends what MainWindow would (`host('stats', {...})`) and checks the page, or what the page
sent back (`lastSent('saveTodo')`). Nothing to install but Node.js; Edge comes with Windows.

On GitHub both suites run on Windows for every push to `main` and `wip/**` and for every pull request
(`.github/workflows/tests.yml`).

**See the page with sample data** in any browser: serve `wwwroot` and open `index.html?demo` (`js/demo.js`, a fake
host with a realistic day; add `&theme=ember`, `&lang=tr`, `&name=…`, `&still`). `window.vertiDemo.post(type, data)`
sends a host message by hand.

**Work on the UI in a normal browser** (fast, with fake data, no rebuilds):

```powershell
cd src/Verti.App/wwwroot
python -m http.server 5173
```

Then open `http://localhost:5173`.

**Inspect the real page.** Debug builds allow DevTools. Start Verti with
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9333'` set, then open `edge://inspect` in
Edge and choose the Verti page. You get the console, the element inspector and breakpoints in the JS.

**Add a new message type**

1. Page: `bridge.send('myThing', { … })` or `bridge.on('myThing', (data) => …)`.
2. Host: a new `case "myThing" when data.ValueKind == JsonValueKind.Object:` in `OnWebMessage` that **checks every
   field** before using it, or a `Post("myThing", new { … })` where the data is ready.
3. Add it to the protocol list in `CLAUDE.md`.

**Add a widget**

1. `index.html`: a new `<article class="card" data-widget="mything">` inside the grid.
2. `js/widgets/mything.js` with an `initMything()`; call it from `app.js`.
3. `js/layout.js`: add it to `PRESETS` (its sizes, columns × blocks, and the one it comes in at), `CATALOG`, `ABOUT`,
   `NAMES`, `TALL` and `WIDE`; in `app.css`, draw each size to fill it (`data-cols`, `data-blocks`).
4. A host store in `verti.db` and its messages, if it keeps data; Turkish texts in `i18n/tr.json`; page tests in
   `tests/web`.
5. Styles in `css/app.css`, colors only from the theme variables.

**Give a card an action for the assistant**

In the card's widget file, next to the code its buttons use:

```js
import { defineTools } from '../tools.js';

defineTools('hydration', [{
  name: 'water_drink',                       // card_verb, lowercase
  description: 'Log water drunk now.',       // for the AI model: say what it does and when to use it
  params: { ml: { type: 'integer', required: true, min: 1, max: 5000, description: 'How much, in ml.' } },
  run: ({ ml }) => {
    send('drink', { ml });                   // the same message the card's button sends
    return { done: t('Logged {0} of water', ml), undo: () => send('undoDrink', {}) };
  },
}]);
```

`runTool` has already checked the arguments against `params`. Return `{ result }` (what the model reads; `{ error }`
when it can't be done), `done` (a line for the owner, in `t()`) when something changed, and `undo` when it can be
taken back. To change or remove an item, offer a `…_list` action first so the model has its id; `findOne` also
accepts words. Add a case to `tests/web/assistant.test.js`.

**Add or change a text.** Write the English text in the code (`t('My text')` in JS, `Strings.T("My text")` in C#,
or plain text in `index.html`), then add `"My text": "Türkçe metni"` to `wwwroot/i18n/tr.json`.

**Set up another PC** (a laptop, say)

1. Install [Git](https://git-scm.com/download/win) and the [.NET 10 SDK](https://dotnet.microsoft.com/download).
2. `git clone https://github.com/berkaygidirisli/Verti.git` (sign in to GitHub when asked; the repo is private).
3. In the `Verti` folder: `dotnet test` (and `node tests/web/run.mjs` if Node.js is installed), then the release build below.

Your settings, to-dos and Google sign-in are per PC (`%AppData%\Verti`). The Google client is built into Verti,
but git doesn't carry it: before building on a new PC, put `google-client.json` in `src\Verti.App\` (the build
says "Google client built in from …"), then add the account in Settings.

**Make a release build**

```powershell
dotnet publish src/Verti.App -c Release -o "$env:LOCALAPPDATA\Programs\Verti"
```

Start that `Verti.exe` once. If *Start with Windows* is on, Verti points the login entry at whichever `Verti.exe`
is running (`Startup.Refresh`), so from now on Windows starts the release copy. Careful: running a Debug build
later points it back at the Debug one; start the release copy again afterwards.

---

## 14. The voice assistant

Win + Shift + A (Settings → Assistant), the mic button at the bottom right, or the wake word starts a request.

1. **Listening.** `Microphone` gives 80 ms of samples at a time. While idle, with a wake word on, each goes to
   `WakeWord`; a score of 0.5 or more starts a request. While recording, `Utterance` keeps them until 1.2 s of quiet
   after speech (or 15 s; 6 s with no speech gives up).
2. **Speech to text.** `SpeechToText` runs Whisper (large-v3-turbo, 8-bit, about 870 MB, downloaded on first use) on this PC. With the
   language you speak on "Either", Whisper first tells whether it is Turkish or English (only those two: among all its
   languages it took short Turkish for others), then writes it down in that one. It runs on the first discrete
   graphics card Vulkan lists (`VulkanDevices`), not device 0, which on a laptop can be the processor's graphics. The host
   sends `assistantHeard`; the page shows it and sends it back as `assistantAsk`, with its actions (`toolSpecs()`)
   and which cards are on which page. A typed request starts here.
3. **Understanding.** Verti runs no AI model itself (it had a built-in Qwen3 4B until 2026-12-22; too small to be
   relied on). `AssistantService` uses the one connected in Settings → Assistant, "Connect to": the Claude API, or any
   OpenAI-compatible API, which covers the ready-made services in the list (OpenAI, Google Gemini, OpenRouter, Ollama
   or LM Studio on this PC, each just a filled-in address, `SERVICES` in `js/assistant.js`) and another server or an
   agent of the owner's own. With none connected a request answers "Connect an AI model in Settings → Assistant".
   "Test connection" sends one small request with an action offered (`AssistantService.Test`). The API key is
   forgotten when the address moves to another server (`ApiKeys.SameServer`). The system prompt is `assistant/GUIDE.md`, the date and time, and the page's context.
4. **Actions.** Each action the model calls goes to the page as `assistantCall`; `runTool` checks it and runs it
   through the card's own code, and the result comes back as `assistantResult`. The page shows the `done` lines and
   keeps the `undo`s for the Undo button. Up to 6 rounds, then the model answers.
5. **Reply.** `assistantReply` shows the answer (Markdown) and, with "Speak the replies" on, `Voice` reads it in its own language: a Piper voice (Turkish or English, about 65 MB each, downloaded on first use) or a Windows voice.

**The conversation goes on.** A request is sent to the model with the requests and answers before it
(`Assistant/Conversation.cs`), so "move it to Friday" or a short answer to the assistant's question is understood.
`Agent.Converse` returns a request's own turns (the owner's words, the actions and their results, the final answer)
and `AssistantService.Ask` adds them once the answer stands; a cancelled or failed request is not remembered. The
conversation is kept in `%AppData%\Verti\assistant-chat.json`, so it goes on after a restart, until the panel's
"New chat" (`assistantNewChat`), which shows while there is something to forget (`assistantChat { requests }`).
It is kept short, as all of it goes with every request: the newest 12 requests, 24,000 characters in all, a long
action result cut to 2,000; the oldest requests fall off whole. Each remembered request carries its time, and
`GUIDE.md` tells the model that old results may be out of date and to look again before changing anything.

Whisper loads while the owner speaks (or as soon as the text field gets focus); it and the voice stay loaded for 10 minutes after a request, then are unloaded to free memory.

The wake word: Settings offers "Hey Verti" (Verti's own model, `Assets/hey_verti.onnx`, trained with openWakeWord's
training on synthetic speech), openWakeWord's ready-made "Hey Jarvis", or a `.onnx` file of your own.

