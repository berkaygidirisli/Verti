# CLAUDE.md: project brief for Claude Code

Read this first. It covers what Verti is, what was already decided (don't re-litigate these without asking), what exists, and what to do next.

## What Verti is

Berkay (the owner) has a **1080×1920 portrait monitor** that mostly sits unused. Verti turns it into a **dashboard and personal agenda that behaves like a live wallpaper**, similar to Wallpaper Engine. It sits behind the desktop icons and never gets in the way of normal windows.

Requirements from the owner:
- Practical, useful, and works on **any monitor configuration**. Build for **vertical first**; landscape comes later.
- **Customizable design.** Built-in themes, plus any number of the owner's own (Settings → Appearance → + New theme):
  - **Cream:** light cream tones, gray text, easy on the eyes
  - **Ember:** dark gray background, white text, bright orange accent
  - **Vice:** night-purple background, white text, hot-pink accent (a neon-night look the owner asked for, after GTA VI)
- Widgets: **Calendar, To-do list, Plans, Weekly/Monthly schedule, Photo album, Music (YouTube Music / Spotify), Device list and status** (CPU, GPU, RAM, storage and running processes for this PC *and* his home server).
- Widgets should be **movable and resizable** (edit mode), and **themes customizable**.
- **Subtle animations**, switchable off.
- A **settings button in the top-right corner** (alone, not next to the greeting). Settings cover account switching (Google), theme, animations on/off, layout, devices, and general options. No sound settings: the owner controls volume from the music card.

The design mockup (Cream, Ember and the Settings panel) is on Claude: https://claude.ai/artifact/DvfW6Z51yJssEQmtG3kZ8E. Match it.

## Decisions already made

| Topic | Decision | Why |
|---|---|---|
| Host | **Own program**, not a Wallpaper Engine / Lively web wallpaper | Full control over the hotkey edit mode, settings and startup |
| Stack | **C# / .NET 10 WPF shell + WebView2**, UI in **HTML/CSS/JS modules** | Owner knows C# from Unity; Windows APIs (media session, LibreHardwareMonitor, Win32) are first-class in .NET; the web UI makes theming and responsive layout easy |
| Backend | **No separate process**. The C# host pushes data to the UI over WebView2 messages | Simpler; one process |
| Wallpaper mode | Window attached behind the desktop icons, and **usable while the icons stay on top**: a low-level mouse hook on its own thread (`Desktop/DesktopMouseWatcher.cs`) sees the mouse over Verti's monitor, and where no icon or window covers Verti the host posts moves and left presses to WebView2's input window (`Chrome_RenderWidgetHostHWND`). A press waits 60 ms and is dropped if Explorer selected an icon with it, or if nothing clickable is under it (the host asks the page: `vertiClickable` in `app.js`), so a held press on empty space draws Explorer's selection box. Wheel and hover go through the page instead (`wheel`, `pointer` messages; `.hovered` stands in for `:hover`), because Chromium hands a posted wheel to the window under the cursor and Windows ends its hover at once. A precision touchpad's two-finger scroll skips the mouse hook, so the host reads the touchpad as raw input and turns two moving fingers into the same `wheel` messages (`Desktop/TouchpadScroll.cs`). Keys too: while a Verti text field has focus and the desktop is the active window, a low-level keyboard hook (`Desktop/DesktopKeyboard.cs`) posts them to the same window, characters as `WM_CHAR` in the active keyboard layout; Ctrl shortcuts (A, C, X, V, Z, Y) go to the page as `keyCommand`, Win and Alt shortcuts stay with Windows. Verti never leaves its place below the icons; a press anywhere else ends the typing (`blurField`) | Owner wants to use widgets without a hotkey and keep desktop icons visible. The icon layer takes all mouse and key input on the wallpaper itself, so it has to be handed over |
| Layout mode | **Global hotkey Win + Shift + D**: detaches into a topmost window to move, resize, hide and bring back cards, then goes back | Owner's split: using widgets ≠ arranging them |
| Music | **Windows media session (SMTC)** first: `GlobalSystemMediaTransportControlsSessionManager` shows now-playing and play/pause/next for *any* player. Owner mostly uses **YouTube Music**. A **Now playing** tab shows that; a **YouTube** tab plays the owner's YouTube playlists (YouTube Data API + embedded player). **No Spotify tab** (owner has no Premium) | YouTube Music has no official public API. Spotify dev mode needs Premium and was restricted in Feb 2026; Spotify can't play inside WebView2 (no Widevine) |
| Calendar | **Local store always**; **two-way sync with Google Calendar** once a Google account is added in Settings | Works offline; syncs when connected |
| Home server | CasaOS box running **Glances** (REST API, default port 61208) | No custom agent needed |
| PC sensors | CPU / RAM / disk via Win32; **GPU load and temperatures via LibreHardwareMonitorLib**. Verti runs **without admin**, so CPU, motherboard and disk temperatures (kernel driver) stay unread | It's a .NET library; asking for admin at every login isn't worth one number |
| Logo | **The V as a check mark**, orange on Ember's dark tile (`src/Verti.App/Assets/verti-icon.svg`; `tools/make-icon.ps1` draws `verti.ico`, the exe's, windows' and tray's icon). Wordmark: that check as the V, "erti" handwritten with the same pen, all in the accent color (`Assets/wordmark.svg`; on the first-run setup's welcome screen). Made with Gemini (Antigravity) and Impeccable | Picked by the owner, 2026-12-18 |
| Fonts | **Space Grotesk** (headings, numbers, clock) + **Inter** (body) by default. The owner likes these. Settings can swap them for a Windows font (page, clock and date separately) | |
| Week start | Monday | Owner is in Türkiye |
| Language | **English or Türkçe** (Settings → General). English is written in the code; `wwwroot/i18n/tr.json` maps each English text to Turkish, for the page (`js/i18n.js`: `t('…', args)`, `translatePage()` for index.html's fixed texts, `num`, `pct`) and the host (`Services/Strings.cs`: `Strings.T`). A new language reloads the page. English dates are British (`en-GB`: "Friday, 18 December 2026", the day before the month, whatever the PC's region; owner, 2026-12-21) | One table for both sides; no build step |

### Theme tokens (in `wwwroot/js/themes.js`)

| Token | Cream | Ember | Vice |
|---|---|---|---|
| bg | #F4EFE4 | #1C1C1C | #1B1035 |
| card | #FBF8F1 | #262626 | #26174A |
| line | #E4DCCB | #383838 | #3D2A66 |
| text | #45433F | #EDEDED | #FFFFFF |
| muted | #69665F | #B5B5B5 | #D2C2F0 |
| accent | #7A5E37 | #FF7A1A | #FF5FA8 |
| on-accent | #FFFFFF | #1C1C1C | #1B1035 |
| track | #ECE5D6 | #3A3A3A | #382660 |
| soft | #EFE7D6 | #33291F | #3B1E4F |
| clock | #45433F | #FFFFFF | #FF5FA8 |

Keep text contrast at **4.5:1** or better when adding colors.

### Animation rules

- Animate **transform and opacity** (and bar widths) only. It runs all day, so it has to be cheap.
- Keep motion subtle: number tweening, bars gliding, a clock crossfade, to-do check-off settle, a card cascade on load, a page slide, a theme crossfade, slow photo crossfades.
- Turn everything off with `body.no-anim` (a setting) and `prefers-reduced-motion`.
- While a fullscreen app, game or presentation runs (`SHQueryUserNotificationState`), the host stops stats and server polls and sends `paused`; the UI holds its animations and the slideshow (a setting, on by default). The reduced-motion rule only applies with the "Follow reduce motion" setting (`body.follow-rm`).

## What exists now

This was the starting skeleton; everything has grown since. For a full tour of the code see `docs/HOW-IT-WORKS.md`; tests are in `tests/Verti.Tests` (`dotnet test`, the host) and `tests/web` (`node tests/web/run.mjs`, the page: the real page in headless Edge behind a fake host, so tests send host messages and read what the page sends back; `VERTI_SCREENS=1` runs the layout tests on 40 screens instead: 5 resolutions × Windows 100–175% × Size 70/100%).

```
Verti.sln
src/Verti.App/
  Verti.App.csproj          net10.0-windows10.0.19041.0 (for WinRT media controls), WPF, Microsoft.Web.WebView2
  app.manifest              PerMonitorV2 DPI awareness
  App.xaml(.cs)             single instance, loads settings, shows MainWindow
  MainWindow.xaml(.cs)      WebView2 host; wallpaper/edit modes; hotkey; message handling; stats timer (2 s)
  Desktop/WallpaperHost.cs  attach behind the icons: 24H2+ strategy (child of Progman, below SHELLDLL_DefView), then classic WorkerW, then bottom-window fallback
  Desktop/MonitorService.cs picks the configured monitor (by its lasting id, `monitorId` in settings.json: Windows can give a screen another `\\.\DISPLAYn` after a restart), else the first portrait one, else primary
  Services/SettingsStore.cs %AppData%\Verti\settings.json (theme, animations, userName, monitorDevice)
  Services/SystemStatsService.cs CPU (GetSystemTimes), RAM (GlobalMemoryStatusEx), fixed disks
  Native/Win32.cs           P/Invoke
  wwwroot/index.html        dashboard markup + settings drawer
  wwwroot/css/app.css       all styles; theme tokens as CSS variables
  wwwroot/js/app.js         wiring: settings, edit mode, widgets, start-up
  wwwroot/js/bridge.js      host messaging; isHosted=false in a plain browser
  wwwroot/js/themes.js      theme definitions + applyTheme()
  wwwroot/js/widgets/       clock.js, calendar.js, todo.js (localStorage), stats.js (+ mock stats for browser)
```


### Host ↔ UI message protocol

Every message is `{ "type": string, "data": object }`.

**UI → host**
- `ready`: the host replies with `settings`, `mode` and `stats`
- `saveSettings { language?, theme?, customThemes?, emberAtNight?, followReducedMotion?, pauseWhenFullscreen?, scale?, backgroundOn?, backgroundWallpaper?, backgroundTransparency?, cardTransparency?, headingFont?, textFont?, clockFont?, dateFont?, clock24?, dateFormat?, snapCards?, eventRemind?, birthDate?, place?, setupDone?, animations?, userName?, serverAddress?, serverPassword?, startWithWindows? }`: `language` is `en` or `tr`: the host rebuilds the tray menu and reloads the page in it (the language is injected before the page loads, as `window.vertiLang`); `theme` is `cream`, `ember`, `vice` or the id of one of `customThemes`; `customThemes` is the whole list of the owner's themes, `[{ id, name, colors }]` (up to 50; id lowercase letters, digits and `-`; name 1–40 chars; `colors` every token of `themes.js` as `#RRGGBB`), or it is ignored. Deleting the theme on screen goes back to Cream. `clock` (the clock's color) may be left out: a theme made before it uses its `text` color. A settings.json from before (one `customTheme`) becomes a theme with id `custom` named Custom. `scale` (0.5–2) is the WebView2 zoom on top of Windows' display scaling (Settings → Appearance → Size); `devicePixelRatio` includes it. On a new install the first-run setup picks it (`layout.js` `bestScale`): the largest Size at which the default cards fit on one page, bigger on a big screen at 100% Windows scaling. `backgroundWallpaper` shows the Windows wallpaper of Verti's monitor (`Services/DesktopWallpaper.cs`) instead of the picked picture; `backgroundTransparency` and `cardTransparency` are 0–100 (% of the picture showing through the theme background and through cards). `headingFont` (headings and numbers, `--font-display`), `textFont` (body text, `--font-body`), `clockFont` and `dateFont` are family names from `app.js`'s `FONTS` (host accepts letters and spaces only), `dateFormat` is `long`, `medium` or `short`. `eventRemind` is the minutes before a timed event its reminder shows: 0 (off), 5, 10 (default), 15, 30 or 60. `birthDate` (`YYYY-MM-DD` from 1900 to today, or empty) is the astrology card's (`js/widgets/astrology.js`), set on the card or in Settings → Cards: the page works out the sun sign from it (`js/sky.js`). The card works everything else out itself, every 30 minutes, and takes sunrise and sunset from `sun`. `place` (`{ name, lat, lon }`, name 1–100 chars, or null to remove it) is chosen on the card from Open-Meteo's free place search (the page asks it directly; only the typed text is sent); it wins over Windows location for sunrise and sunset, and the host replies with `settings`. `setupDone` is false only on a new install (no settings.json yet; one from before counts as done) until the first-run setup sends true; the page shows the setup while it is false. `snapCards` (default false): true, cards float up to fill gaps; false, they stay where they are dropped (`js/layout.js`). `startWithWindows` sets the HKCU `Run` registry value (`Services/Startup.cs`), not settings.json. `serverAddress` (up to 200 chars, empty = none) makes the host poll the server right away. `serverPassword` is the Glances password (user `glances`, HTTP Basic); the host keeps it DPAPI-encrypted in `%AppData%\Verti\glances.pwd`, and an empty string removes it
- `locate`: the astrology card's "Use my location": from now on (kept in settings.json as `useLocation`) the host asks Windows where the PC is for sunrise and sunset, as with Ember after sunset, and replies with `settings` whether or not it got a place
- `setEditMode { edit: bool }`
- `setHotkey { modifiers, key }`: the layout hotkey. Modifiers as RegisterHotKey (Alt 1, Ctrl 2, Shift 4, Win 8, at least one), key a virtual key: A–Z, 0–9 or F1–F12 (`Desktop/Hotkey.cs`). The host replies with `hotkey` and `settings`
- `setMonitor { device }`: moves Verti to that monitor (one of `monitors`) in its current mode and saves the choice; the host replies with that monitor's `layout` and `settings`
- `pickBackground`: opens a file picker; the choice becomes the background image (turned on) and the host replies with `settings`
- `saveLayout { page, grid: { cols, rows, row }, pages: [{ items: [{ id, x, y, w, h }] }], others: [{ page, grid, pages }] }`: each page lists the cards on it; `page` is the one on screen (Verti starts there). `grid` is the grid it was made on (columns, rows, row height in CSS px); on another grid the page scales it (`js/layout.js`). `others` are the arrangements made on other grids (another Size, Windows scaling or resolution; up to 5): the one made on the grid on screen comes back, with the cards of the top-level `pages` (the last saved): cards added or removed on another grid since are added or removed on it too. The clock holds the date and greeting (1 × 1 the time, 2 × 1 with the date, 2 × 2 with the date, greeting and Next); a file from before it, with `clock`, `date` and `greeting` items and their `align`/`valign`, becomes one clock card on each page (`js/layout.js`). Stored as is in `%AppData%\Verti\layouts\<monitor>-<orientation>.json` (`<monitor>` from the monitor's lasting id, its model and connector; a file from before, named `DISPLAY2-…`, is copied over once)
- `getEvents { from, to }`: dates `YYYY-MM-DD`, inclusive; the host replies with `events`
- `saveEvent { id?, title, date, start?, end?, note?, early? }`: insert or update (no id = new). Times `HH:mm`; no `start` = all day. `early`: days before to remind too, any of 1, 2, 7, 14, 30 (local only, not synced). The host validates (`Services/EventStore.cs`)
- `deleteEvent { id }`
- `getTodos`: the host replies with `todos`
- `saveTodo { id, text, done, remind?, repeat?, snooze? }`: insert or update; the UI makes the id. Text is trimmed, 1–500 chars (`Services/TodoStore.cs`). `remind` (local `YYYY-MM-DDTHH:mm`, null = no reminder) makes it a reminder, `repeat` `none`, `day`, `week` or `month`, `snooze` a later time for this once
- `deleteTodo { id }`
- `getPhotos`: the host replies with `photos`. `addPhotoFolder` opens a folder picker and adds the choice; `removePhotoFolder { folder }` removes one. Both reply with `settings` and `photos`
- `getMusic`: the host replies with `music`. `addMusicFolder` opens a folder picker and adds the choice; `removeMusicFolder { folder }` removes one. Both reply with `settings` and `music`
- `getHydration`: the host replies with `hydration`. `drink { ml }` (1–5000) logs a drink now, `undoDrink` removes today's last one, `saveHydration { target?, sizes?, remind? }` changes the goal (target 100–10000 ml, `sizes` the two quick buttons, 10–5000 ml each, `remind` 0 = off or 30, 45, 60, 90, 120 minutes; kept in settings.json). Each replies with `hydration` (`Services/HydrationStore.cs`)
- `getCustomCards`: the host replies with `customCards`. `saveCustomCard { id, name, view, goal?, unit?, step?, date? }` inserts or updates one of the owner's own cards (the UI makes the id, lowercase letters, digits and `-`, up to 40; name 1–40 chars; `view` `progress` (`goal` and `step`, the quick add, above 0 up to 1,000,000; `unit` up to 12 chars), `streak`, `chart` (`unit`), `countdown` (`date` `YYYY-MM-DD`) or `terminal` (a command card: `command` one line of 1–2,000 chars without control characters, `every` 0 = once, kept running, or 2–86,400 seconds after it ends, `fit` `log` or `art`, `cols` and `blocks` 1–4, its largest size) or `animation` (`fit` one of the 18 braille animations of `js/braille.js`, `CustomCardStore.Animations`; `cols` and `blocks` as a command card; the page draws it, nothing runs) or `app` (a card the assistant built: `code`, a JavaScript module of up to 200,000 chars, `style`, CSS of up to 50,000, `cols` and `blocks`; saved without `code`, as the form does to rename or resize it, it keeps its code and style); what a view doesn't use is dropped; up to 50 cards), `deleteCustomCard { id }` (its numbers go too), `logCustom { id, date, value }` sets a card's number for a day (`date` from the last 400 days up to today, `value` 0–1,000,000,000, 0 removes the day; a streak's tick is 1). Each replies with `customCards` (`Services/CustomCardStore.cs`)
- `saveCardData { id, data }`: a built card (`app`) keeps its own data: `data` is JSON text of up to 100,000 chars (`custom_data` in `verti.db`, this device only), given back to that card when it starts. The card's code wrote it: the page passes it on at most once a second and the host only stores it. No answer
- `previewCard { code, style }`: a card the assistant just wrote (`my_card_build`), checked like a saved one and kept in memory only (`CustomCardStore.ParseDraft`): the host serves it to the preview's box as card `preview`, so the owner sees it run before adding it. No answer. `getCardCode { id }`: the assistant reads a built card to change it (`my_card_code`); the host replies with `cardCode { id, code, style }`, the one time a built card's code goes to the page, and only as text for the model
- `allowCommand { id }`: a command card's "Allow…": the host asks the owner in a Windows dialog that shows the whole command (default No) and keeps a yes for that exact command line, on this PC only (`custom_cards.allowed`, not carried between devices); a command changed here, by the assistant or by another device asks again. The page can only ask for the question. The host replies with `customCards`. `showCommands { ids }`: the command cards on the page on screen; only their commands run, if allowed and not while a fullscreen app runs (`MainWindow.RunCommands`). `runCommand { id }` starts one that has ended again
- `getSubscriptions`: the host replies with `subscriptions`. `saveSubscription { id, name, price, currency, period, start }` inserts or updates (the UI makes the id; name 1–100 chars, price above 0 with at most 2 decimals, `currency` an ISO code like `TRY`, `period` `week`, `month` or `year`, `start` the first payment `YYYY-MM-DD`), `deleteSubscription { id }`. Both reply with `subscriptions` (`Services/SubscriptionStore.cs`)
- `getFinance`: the host replies with `finance`, and fetches prices again every 5 minutes (not while a fullscreen app runs). `saveFinanceItem { kind, code, name }` follows an item: `kind` `currency` (code `USD`, three capitals, not TRY), `gold` (code one of `gram-altin`, `ceyrek-altin`, `yarim-altin`, `tam-altin`, `cumhuriyet-altini`), `crypto` (code the CoinGecko id, from `searchCrypto`) or `fund` (code the TEFAS code, 2–6 capitals or digits); `name` 1–100 chars. Its id is `kind:code`; an item already followed stays as it is; a new coin gets its past year from CoinGecko. `deleteFinanceItem { id }` stops following it, holdings and prices too. `saveHolding { id, item, amount, cost, date }` inserts or updates (the UI makes the id; `amount` above 0, at most 8 decimals; `cost` the TRY paid in all, 0 or more, at most 2 decimals; `date` `YYYY-MM-DD`, not in the future), `deleteHolding { id }`. `setFundPrice { item, date, price }` types a fund's price for a day. Each replies with `finance` (`Services/FinanceStore.cs`). `getFinanceHistory { id, days }` (7, 30 or 365) replies with `financeHistory`. `searchCrypto { query }` (1–50 chars) replies with `cryptoResults`
- `getDiet`: the host replies with `diet`. `saveFood { id, name, unit, kcal, protein?, carbs?, fat?, portion? }` inserts or updates one of the owner's foods (the UI makes the id; one from Open Food Facts is `off:<barcode>`; name 1–100 chars; `unit` `g` (values per 100 g, `portion` the grams usually eaten, 1–5000) or `portion` (values per portion); kcal 0–5000; protein, carbs and fat 0–1000 g or null = unknown), `deleteFood { id }` (past entries keep their values). `saveEntry { id, meal, food, amount }` inserts or updates what was eaten (`meal` `breakfast`, `lunch`, `dinner` or `snack`; `amount` grams of a `g` food, up to 5000, or portions, up to 100); a new one is today's, an edited one stays on its day, and its values are worked out from the food when saved. `deleteEntry { id }`. `saveDietGoal { kcal, protein?, carbs?, fat? }` (kcal 500–10000, the others 0–1000 g, 0 or left out = no goal; settings.json). Each replies with `diet` (`Services/DietStore.cs`). `searchFoods { query }` (1–100 chars, a name or a barcode number) replies with `foodResults`; `getFoodProduct { code }` with `foodProduct`
- `getPlans`: the host replies with `plans`
- `savePlan { id, title, milestones: [{ id, text, done }] }`: saves the whole plan; its milestones are replaced by this list, in this order. Title 1–200 chars, up to 100 milestones of 1–500 chars (`Services/PlanStore.cs`)
- `deletePlan { id }`
- `googleAddAccount`: opens the browser to sign in; the new account becomes the active one (an account already here is signed in again)
- `getGoogle`: the host replies with `google` (sent when Settings opens)
- `mediaControl { action: 'playPause' | 'next' | 'previous' | 'shuffle' | 'repeat' }`: controls the shown media session. `repeat` cycles off → all → this song
- `mediaSeek { positionMs }`: moves the shown player to that place in its song (0 to 24 hours; clamped to the song), where the player lets Windows do it (`canSeek`)
- `mediaVolume { level }`: 0..1, the shown player's volume in the Windows mixer (`Services/AppVolume.cs`). For a browser that is every tab of it
- `googleCancelSignIn`: stops waiting for the browser sign-in
- `googleUseAccount { key }`, `googleSignOut { key }` (revokes at Google and deletes the token), `googleSync` (sync now)
- `getYoutube`: the host replies with `youtube`. `youtubeConnect` opens the browser to allow YouTube (read-only) for the active Google account; `youtubeCancelConnect` stops waiting
- `getYoutubeVideos { id }`: one of the `youtube` playlists; the host replies with `youtubeVideos`
- `getDeviceSync`: the host replies with `deviceSync` (sent when Settings opens). `setDeviceSync { on }` turns sync between devices on or off (kept in settings.json as `deviceSync`, each device's own choice); on, it opens the browser to allow Drive's app folder if that isn't allowed yet. `deviceSyncConnect` asks for that permission again, `deviceSyncCancelConnect` stops waiting
- `keyboard { active }`: a text field got (true) or lost (false) focus; while true, and Verti is wallpaper, the host forwards the keys to it
- `setClipboard { text }`: Ctrl + C / X in a text field (up to 100,000 chars)
- `assistantListen`: the mic button: starts listening, or ends a recording early (as the assistant hotkey does)
- `assistantPrepare`: the assistant's text field got focus: the host loads Whisper (and downloads missing voices) while the owner types
- `assistantCancel`: stops what the assistant is doing (listening, a download, a request)
- `assistantPanel { open, rect: { x, y, w, h }, state, status, error, heard, reply, done: [{ text, undone }], undo, newChat, look: { theme, scheme, still } }`: what the assistant's panel shows and where it is (window pixels), sent whenever that changes (not for the moving bars). As wallpaper the panel is behind every window, so while it is open the host shows the same panel in a small topmost window exactly over it (`Desktop/AssistantFloat.cs`: a second WebView2 with `float.html`, `js/float.js`, made on first use, never taking the focus by itself; not in layout mode). The host checks the place (`AssistantFloat.Place`: open, inside Verti's monitor) and passes the message on to that window as `panel`, and `assistantLevel` too; its page only draws it, every text as text. What is pressed or typed there (`floatAction { name: 'close' | 'undo' | 'newChat' | 'typing' | 'ask', text? }`, checked by `AssistantFloat.ParseAction`) comes back to the page as `assistantPanelAction { name, text }`, which does it with its own panel's code
- `assistantNewChat`: the panel's "New chat": stops what runs and forgets the conversation; `getAssistantChat` asks how long it is. The host replies to both with `assistantChat`
- `assistantAsk { text, tools, context }`: a request (typed, or `assistantHeard`'s text sent back), up to 1,000 chars. `tools` are the page's actions (`js/tools.js`' `toolSpecs()`: `[{ name, description, parameters }]`, up to 100, name `^[a-z][a-z0-9_]{1,63}$`, `parameters` a JSON Schema object); `context` (up to 4,000 chars) says which cards are on which page. The host runs the model and replies with `assistantCall`s, then `assistantReply`
- `assistantResult { id, result }`: what an `assistantCall` gave (any JSON, up to 20,000 chars); unanswered after 20 s, the model is told it took too long
- `findEvents { id, from, to }`: the calendar's actions look events up without moving the calendar; the host replies with `foundEvents`
- `getAssistantModels`: the host replies with `assistantModels`. `assistantDownload` downloads the models the settings need now (else on first use). `assistantStopDownload { id }` stops that file's download (running or waiting); its `.part` stays, and "Download now" or the next request that needs it carries on from there (until then it isn't fetched ahead)
- `assistantKey { provider, key }`: `provider` `openai` (the server's) or `claude`; the key (up to 500 chars, empty removes it) is kept DPAPI-encrypted in `%AppData%\Verti\assistant-<provider>.key` and never goes back to the UI. The host replies with `settings`
- `setAssistantHotkey { modifiers, key }`: as `setHotkey`, not the layout hotkey; the host replies with `assistantHotkey` and `settings`
- `pickWakeModel`: a file picker for an openWakeWord `.onnx` (wake becomes `custom`); the host replies with `settings`
- `assistantTest`: Settings → Assistant's "Test connection": the host sends the connected model one small request, with an action offered, and replies with `assistantTest`
- `saveAssistant { on?, voice?, voiceEngine?, voiceTr?, voiceEn?, speech?, wake?, backend?, serverUrl?, serverModel?, claudeModel? }`: `speech` `auto` (Whisper tells Turkish from English, only those two), `en` or `tr` (Whisper's language); `wake` `off`, `verti` (the shipped "Hey Verti"), `jarvis` or `custom` (only with a file picked); `backend` `none` (nothing connected), `server` or `claude`; `serverUrl` an http(s) address of an OpenAI-compatible API (`…/v1`), up to 300 chars (the page's "Connect to" list fills it in for OpenAI, Gemini, OpenRouter, Ollama and LM Studio: `SERVICES` in `js/assistant.js`); when it moves to another server the host forgets the saved `openai` key; `serverModel` its model name; `claudeModel` a model id (lowercase letters, digits, `.` and `-`); `voiceEngine` `piper` (natural voices, downloaded) or `windows`; `voiceTr` `fahrettin`, `fettah` or `dfki`; `voiceEn` `ryan`, `amy`, `lessac` or `alba` (`Assistant/ModelFiles.cs`). The host replies with `settings`
- `quit`

**Host → UI**
- `settings { language, theme, customThemes, emberAtNight, night, sun: { rise, set, located }, followReducedMotion, pauseWhenFullscreen, scale, backgroundImage, backgroundOn, backgroundWallpaper, background: { key, fit } | null, backgroundTransparency, cardTransparency, headingFont, textFont, clockFont, dateFont, clock24, dateFormat, snapCards, eventRemind, birthDate, place, setupDone, hotkey, hotkeyModifiers, hotkeyKey, monitor, monitors: [{ device, text }], insets: { top, right, bottom, left }, animations, userName, monitorDevice, serverAddress, serverPassword, photoFolders, musicFolders, startWithWindows }`: `serverPassword` is only `true`/`false` (a password is saved); the password itself never goes to the UI. `night` is true between sunset and sunrise (`Services/SunTimes.cs`: from the chosen `place`, else Windows location once Ember after sunset is on or `locate` was sent, else 19:00–07:00; `sun.located` is true with either); the host sends `settings` again when it flips. The UI shows Ember while `emberAtNight && night`. `hotkey` is its readable name (`hotkeyRefused`: neither Windows nor the keyboard hook can give it; Settings says so where it is changed), `monitor` is the device in use (e.g. `\\.\DISPLAY2`), each `monitors` text e.g. "Display 2 · 1080×1920 portrait". `insets` are the window pixels the taskbar (and other docked bars) take at each edge of Verti's monitor; the page keeps its cards, dots and buttons clear of them, and the host sends `settings` again when they change. The background picture (chosen file or Windows wallpaper) is served at `https://photos.verti.local/background`; the UI adds `?v=` + `background.key`, which changes with the file, and fits it as `background.fit` says (cover, contain, stretch, center, tile, as Windows fits the wallpaper). The host sends `settings` again when the wallpaper changes
- `hotkey { error }`: after `setHotkey`; `error` null = registered, else why not (the old hotkey stays)
- `paused { active }`: a fullscreen app started or ended (only with `pauseWhenFullscreen`)
- `openSettings {}`: the tray menu asks the UI to open the Settings drawer
- `mode { edit: bool, attach: string }`: `attach` says which attach strategy worked
- `stats { machine, cpu, cpuTemp, gpu: { name, load, temp } | null, ram: { usedGb, totalGb }, disks: [{ name, usedGb, totalGb }], processes: [{ name, cpu }] }`: GPU and temperatures come from LibreHardwareMonitorLib. `processes` are the programs using the most CPU since the last sample, up to eight (% of the whole CPU, a program's processes summed; empty on the first sample); the card lists as many as it has room for. Without admin rights (Verti starts without them) only the GPU reads; `cpuTemp` and `gpu.temp` are null when unreadable
- `events { from, to, items: [{ id, title, date, start, end, note, early }] }`: events live in SQLite at `%AppData%\Verti\verti.db`. Every minute the host shows one Windows notification for the events due a reminder (`EventStore.TakeDueReminders`): a timed one from `eventRemind` minutes before its start until it starts, an all-day one on its day from 09:00 (both only while `eventRemind` isn't 0), and each `early` day from 09:00. Each once per date and start (`notified` column), not while a fullscreen app runs
- `todos { items: [{ id, text, done, remind, repeat, snooze }] }`: in the order they were added, also in `verti.db`. On its first hosted start the UI moves any old localStorage to-dos over. Reminders stay local (Google Tasks has no time of day). Every minute the host shows one Windows notification for the open to-dos whose time (`snooze`, else `remind`) has come, once per time (`notified` column), not while a fullscreen app runs. The card lists due ones first with Snooze (10 minutes); checking off a repeating one moves `remind` on to its next time instead of marking it done
- `hydration { target, sizes, remind, today, canUndo, weekStart, week: [ml × 7] }`: water drunk today and on each day of this week from Monday (`weekStart`, `YYYY-MM-DD`), from the `drinks` table in `verti.db`; a day runs from midnight. The UI asks again when the day changes. With a reminder set, the host shows a Windows notification (the tray icon's) when nothing was drunk for that long, between 09:00 and 22:00, while today is under the target, not while a fullscreen app runs
- `customCards { items: [{ id, name, view, goal, unit, step, date, command, every, fit, cols, blocks, allowed, days: { "YYYY-MM-DD": number } }] }`: the owner's own cards in the order they were made, each with its numbers of the last 400 days (`custom_cards` and `custom_values` in `verti.db`, carried between devices), sent before `layout` after `ready`. A custom card is a recipe, never code (owner, 2026-12-22): the page draws it with one of its views (`js/widgets/custom.js`: its card is `custom-<id>` in the layout, in the catalog's "My cards") and works out totals, runs and the line itself; names and units are only ever set as text. The one exception is `app`, a card the assistant built (owner, 2026-12-22, after recipes proved too limited): its item has `version` (changes with its code) and `data` (what it kept) and never its code, which only its box gets (see "Cards the assistant builds")
- `commandOutput { id, text, running, exit }`: what a command card's command wrote (`Services/CommandRunner.cs`): its last 200 lines of up to 500 chars, without terminal control codes (a clear-screen or cursor-home starts the text anew, which is how an animation's pictures arrive), at most 4 times a second; `exit` is its exit code once it ended. Commands run through `cmd.exe /d /s /c` (UTF-8) in the owner's user folder, as the owner, without a window or input, and are stopped with their child processes. The page shows `text` only as text, and only for an allowed card
- `subscriptions { items: [{ id, name, price, currency, period, start }] }`: in the order they were added, in `verti.db`. No payment log: the next renewal is the start plus whole periods (from the 31st, a short month's last day), worked out by the page and, for the reminder, by the host (`SubscriptionStore.Next`). The card sorts by it and totals per month per currency (no exchange rates). From 09:00 the host shows one Windows notification for the subscriptions renewing today or tomorrow, once per renewal (`reminded` column), not while a fullscreen app runs
- `finance { items: [{ id, kind, code, name, price, change, date, at }], holdings: [{ id, item, amount, cost, date }], error }`: the followed items in the order added, each with its latest price in TRY (`date` the day, `at` when it was fetched or typed, local `YYYY-MM-DDTHH:mm`; all null before the first), `change` the % its source gives (Truncgil: since yesterday; CoinGecko: 24 hours; a fund: against the price typed before it). Prices come from `Services/FinanceService.cs`: currencies and gold from Truncgil's today.json at its buying price (unofficial, no history), crypto from CoinGecko's free API. Verti keeps one price per item and day (the last fetched) in `verti.db`, which is all the graphs use. `error` says which source can't be reached; the prices are then the last ones. Funds have no source (TEFAS blocks automated access): only typed prices. The card (`js/widgets/finance.js`) shows the holdings' worth and gain, then each item; a row opens its graph (week, month or year) and holdings, where a fund's price is typed
- `financeHistory { id, days, points: [{ date, price }] }`: an item's daily prices for the last `days` days, oldest first; days without a price are left out
- `cryptoResults { query, items: [{ id, name, symbol }] | null, error }`: CoinGecko's best matches (at most 10) for `query` as sent; `items` null and `error` set when it can't be reached
- `diet { goal: { kcal, protein, carbs, fat }, date, entries: [{ id, date, meal, food, name, amount, unit, kcal, protein, carbs, fat }], weekStart, week: [kcal × 7], foods: [{ id, name, unit, kcal, protein, carbs, fat, portion }] }`: today's entries in the order added, this week's kcal from Monday, and the owner's foods, most eaten first, all in `verti.db`. The UI asks again when the day changes
- `foodResults { query, items: [{ code, name, brand }] | null, error }`: Open Food Facts' products for `query` as sent (`Services/FoodSearch.cs`: their search service, up to 10; a barcode number looks the product up). `items` null and `error` set when it can't be reached. They allow about 10 searches a minute, so the card searches on Enter
- `foodProduct { code, item: { code, name, brand, kcal, protein, carbs, fat, portion } | null, error }`: a product's values per 100 g (kcal from kJ when only that is listed; `portion` its serving size in grams); `item` null when it isn't there or lists no calories. The card saves it as a food (`off:<code>`)
- `plans { items: [{ id, title, milestones: [{ id, text, done }] }] }`: in the order they were added, also in `verti.db`. "+ To-do" on a milestone copies its text into the to-do list (not linked)
- `google { configured, accounts: [{ key, email }], active, busy, signingIn, needsSignIn, status, lastSync }`: sent after `ready` and whenever it changes. `needsSignIn`: Google no longer accepts the active account's saved sign-in (expired or revoked); Settings then shows "Sign in again", which sends `googleAddAccount`. Signing in to an account already here replaces its saved sign-in and keeps its key, so its YouTube and Drive permissions stay. `configured` = the build carries the Google client, or `%AppData%\Verti\google-client.json` exists
- `media { app, title, artist, playing, canPlayPause, canNext, canPrevious, canSeek, canRepeat, repeat: 'none' | 'list' | 'track', canShuffle, shuffle, volume, positionMs, durationMs, updatedAt, art } | null`: now playing from Windows' media session (`Services/MediaService.cs`). It stays with the shown player, paused or not, until another player starts playing. `art` is a data: URL or null; the UI moves the position on from `updatedAt` while playing. The card's progress bar is a slider on all three tabs: dragging it sends `mediaSeek` (disabled while `canSeek` is false), seeks YouTube's player, or moves My music's song. `volume` is null while the player has no sound output. null = nothing playing
- `youtube { configured, account, connected, connecting, busy, error, playlists: [{ id, title, count }] }`: the active account's YouTube playlists plus Liked videos (`count` null) (`Services/YouTubeLibrary.cs`). The music card's YouTube tab plays them in YouTube's embedded player (`js/widgets/youtube.js`), which must stay visible (200 × 200), so leaving the tab pauses it
- `deviceSync { on, account, connected, connecting, busy, error, lastSync, devices }`: sync between devices (`Services/DeviceSync.cs`): `account` the active Google account's email (null = none, the switch is off-limits), `connected` = Drive's app folder is allowed, `devices` how many devices' files were seen (this one included). Sent after `ready` and whenever it changes. When another device's changes arrive, the host sends the changed cards' messages (`plans`, `subscriptions`, `hydration`, `diet`, `finance`) and `settings`, or reloads the page for a new language
- `youtubeVideos { id, items: [videoId], error }`: the playable videos of a playlist, in order (deleted and private videos left out, up to 1,000). The player is given these ids (200 at most, which is all it keeps: from a longer playlist, 200 in a row from a random place), never the playlist id: it can't open a private playlist (Liked videos always is one) and ignores a new playlist id once one has loaded
- `server { address, online, error, machine, uptime, cpu, cpuTemp, ram: { usedGb, totalGb }, disks: [{ name, usedGb, totalGb }], containers: [{ name, status, cpu }] | null } | null`: the home server from Glances' API v4, or v3 for Glances 3 as apt installs it (`Services/HomeServerService.cs`), every 5 s while an address is set. A bare address means port 61208. Offline: only `address`, `online: false` and `error`. Disks are one per device (Docker bind mounts dropped), named by mount point. `containers` are the Docker containers (CasaOS apps), running and busiest first, from Glances' `containers` plugin (`docker` in v3); null when Glances has none. null = no address
- `photos { folders, items: [url] }`: every image (jpg, png, webp, gif, bmp, avif) in the photo folders and their subfolders, up to 10,000. The URLs are `https://photos.verti.local/<folder index>/<path>`, answered by the host itself (`Services/PhotoLibrary.cs`), which serves only images inside a chosen folder. The card shuffles them and crossfades every 30 s (`js/widgets/photos.js`); after a full round it asks again, to pick up new files
- `music { folders, scanning, tracks: [{ url, title, artist, albumArtist, album, number, durationMs, genre, year, added }] }`: every song (mp3, m4a, aac, flac, ogg, opus, wav) in the music folders and their subfolders, up to 20,000, in folder and file order (`Services/MusicLibrary.cs`). Tags come from Windows' music properties and are kept in the `tracks` table of `verti.db`, so only new and changed files are read; an untagged song is named after its file (`title`) and folder (`album`), `artist` empty, `number` 0. `genre` is its genres joined with `; ` (empty = none), `year` 0 = none, `added` the file's creation time (ms since 1970), for "Recently added". Sent twice per request: at once with `scanning: true` and the last list, then with the folders read again. `url` (`https://music.verti.local/<folder index>/<path>`) plays the song, in byte ranges for seeking; its cover is the same path under `https://music.verti.local/art/` (404 when it has none). Only songs inside a chosen folder are served. The My music tab (`js/widgets/local-music.js`) shows them like a playlist: all songs in one list (sorted by recently added, title, artist, album or year), or grouped by artist (album artist first) → album, album, genre or folder, or searched (view and sort kept in localStorage, `verti.localMusicView`); long lists add rows as they scroll, and plays them in an `<audio>` element outside the card, so it keeps playing on other pages and tabs. It sets `navigator.mediaSession`, so Windows lists it as a media session (`msedgewebview2.exe`, named Verti on the Now playing tab) and media keys work. The song, its place, the queue (up to 2,000 songs, else the whole library), shuffle and repeat are kept in localStorage (`verti.localMusic`), so after a restart the song waits there, paused. Only one of YouTube and My music plays: each starting pauses the other (a `verti-playing` event on `document`)
- `wheel { x, y, delta, horizontal }`: the wheel over Verti as wallpaper, at window pixels (divide by `devicePixelRatio`); `horizontal` = a sideways wheel or touchpad swipe (`WM_MOUSEHWHEEL`, + = right). The page scrolls the card under the point, or turns the page over empty space (sideways: anywhere)
- `keyCommand { name, text? }`: a Ctrl shortcut typed into the focused text field: `selectAll`, `copy`, `cut`, `paste` (with the clipboard's `text`), `undo`, `redo`
- `blurField {}`: a press outside Verti (an icon, another window) ended the typing; the page blurs the field
- `pointer { x, y } | null`: the pointer over Verti as wallpaper (null = gone); the page sets `.hovered` on the elements under it. Widgets must not rely on `mouseleave` there: Windows reports a leave after every forwarded move
- `eventsChanged {}`: Google sync changed events; the UI reloads its range. Synced to-dos arrive as a new `todos`
- `assistant { state, error }`: `state` `idle`, `listening`, `downloading`, `transcribing` or `thinking`; `error` (with `idle`) says what went wrong, in the page's language. Requests come from the assistant hotkey (`settings.assistant.hotkey`, Win + Shift + A at first), the mic button or the wake word (`Assistant/AssistantService.cs`)
- `assistantLevel { level }`: while listening, about 12 a second: the microphone's level, 0..1; the panel's bars follow it
- `assistantChat { requests }`: how many requests the assistant's conversation holds (0 = a new chat; the panel shows "New chat" above 0). The host keeps the conversation (`Assistant/Conversation.cs`, `%AppData%\Verti\assistant-chat.json`) and sends it to the model with every request, so a request can follow the one before; it goes on, also after a restart, until "New chat". Kept short: the newest 12 requests, 24,000 chars, an action's result cut to 2,000. A cancelled or failed request is not remembered
- `assistantPanelAction { name, text }`: something was pressed or typed in the panel above other windows (see `assistantPanel`)
- `assistantHeard { text }`: what Whisper heard (empty: nothing); the page shows it and sends it back as `assistantAsk`
- `assistantCall { id, name, args }`: the model asks for one of the page's actions; the page checks `args` against the action's parameters, runs it through the card's own code (`js/tools.js`' `runTool`), shows its `done` line, keeps its undo for Undo, and answers with `assistantResult`
- `assistantReply { text }`: the model's answer, which may hold simple Markdown (the panel shows it through `js/markdown.js`, which builds elements, never HTML); with `voice` on it is read aloud without the marks, in its own language (`Voice.LanguageOf`), by that language's Piper voice or a Windows voice
- `assistantModels { folder, items: [{ id, name, size, have, downloading, stopped, received, total, error }] }`: the files the assistant's settings need (`whisper`, `melspec`, `embedding` and `jarvis` for the wake word, `voice-tr-…` and `voice-en-…` for the Piper voices of the languages spoken), in `%LocalAppData%\Verti\models` (`folder`), sent while one downloads (about 4 a second). `stopped`: the owner stopped it and it isn't downloading now
- `assistantHotkey { error }`: after `setAssistantHotkey`, as `hotkey`
- `assistantTest { ok, error }`: after `assistantTest`; `error` says what went wrong, in the page's language (nothing connected, unreachable, key refused, the server's error, no answer in 30 s)
- `foundEvents { id, items }`: after `findEvents`, as `events`' items
- `settings.assistant { on, hotkey, hotkeyModifiers, hotkeyKey, speech, wake, wakeModel, voice, voiceEngine, voiceTr, voiceEn, backend, serverUrl, serverModel, claudeModel, keys: { openai, claude } }`: the assistant's settings in the `settings` message; `hotkeyRefused` as for the layout hotkey; `keys` only says whether a key is saved; `backend` is `none` for a settings.json from when Verti had a built-in model (`builtin`, `file`)
- `layout { saved }`: the saved layout file as is, sent after `ready`; null means use the default layout. The UI validates it (`js/layout.js`); a file from before pages (one list of items, hidden cards marked `hidden`) becomes page 1, its hidden cards going to the catalog

### Cards the assistant builds (`js/box.js`, `wwwroot/kit/`, `Services/CardBox.cs`)

Agreed with the owner 2026-12-22 (the plan: https://claude.ai/artifact/8XUFLqMoFZxe4fNn3fokGW). A custom card with view `app` is code the assistant wrote. It is never part of Verti's page:

- **The box:** the page puts `kit/box.html?card=<id>` in an `<iframe sandbox="allow-scripts">` (no `allow=`), from `https://cards.verti.local/`, an address the host answers itself (`CardBox.Answer`: the kit's three files, the bundled fonts, and `/card/<id>/card.js` and `card.css` from the store; nothing else of Verti). Sandboxed, the frame has no origin: no storage or cookies, no way to the page's document or to `chrome.webview` as Verti's page (`MainWindow.IsOwnPage` refuses any other address). The box's policy (`CardBox.Policy`, the same in `box.html`) allows only its own files: no fetch, socket, image or script from elsewhere, no eval, no inline script; the page's `frame-src` keeps the frame from going anywhere else. Checked in Chromium by `tests/web/card/broken` and in WebView2 on the owner's PC by `tests/web/card/proof` (2026-12-22: `chrome.webview` is there in the frame, and the host ignores what it posts).
- **The card kit** (`kit/kit.js`, `kit/kit.css`): the card is a module, `export default function start(verti)`, and `verti` is all it has: `root` (its room under the card's name, which the page draws), `lang`, `size`, `still`, `theme`, `data` and `save(data)`, `on('size' | 'still' | 'theme' | 'lang', fn)` and `frame(fn)` (a picture loop that rests when Verti does). `kit.css` has the classes that look like Verti (`.btn`, `.big`, `.muted`, `.list`, `.meter-track`…) on the theme's tokens, which the page sends.
- **Page ↔ card** are window messages, `{ verti: 'page' | 'card', type }`. The page listens only to a box's own frame (`e.source`) and only for `hello`, `started`, `failed` (shown as text, with Try again), `width`, `typing` (the keyboard hand-over) and `save`. It sends `show` (theme, fonts, language, size, still, color scheme; the first one with the card's data), and, as wallpaper, `pointer` and `wheel` (`.hovered` and scrolling inside the box, as on the page).
- **The assistant writes one** (`my_card_build` in `js/widgets/custom.js`, taught by "Building a card" in `assistant/GUIDE.md`): the draft runs in a preview dialog's box and the model is told whether it started or why it failed; only the owner's button saves it (`saveCustomCard` with the code). `change` rebuilds a built card under its id, after `my_card_code` read it. A card that reaches nothing needs no further question.
- **Not built yet:** bringing in a library from a safe source, and every key (a card reaching a web address, a file the owner picks, the microphone, a command, a connected MCP server's tools), each asked once in a Windows window. A card runs while it is on a page (any page), never from the catalog. A card's data is not carried between devices; its code is (`custom_cards`).

Add new message types the same way. Keep the UI runnable in a plain browser (mock data when `!bridge.isHosted`).

## Google sync (`Services/GoogleAuth.cs`, `Services/GoogleSync.cs`)

- **Client:** Verti's own OAuth client of type *Desktop app* from Google Cloud Console, **built into the program** so users only press Add account. It stays out of git: the build embeds the first of `GoogleClientFile` (MSBuild property or environment variable, a path), `src/Verti.App/google-client.json` (git-ignored), or the building PC's `%AppData%\Verti\google-client.json`; a build without one warns and can't sign in. At run time a `%AppData%\Verti\google-client.json` overrides the built-in one. For other people to sign in, the consent screen must be published (In production), and the Calendar, Tasks, YouTube and Drive app folder scopes need Google's verification.
- **Scopes:** `openid email calendar.events tasks`. Sync between devices is separate: `drive.appdata` in its own token per account (key + `drive`), asked for when its switch is turned on; it needs *Google Drive API* turned on in the Cloud project and the scope on the consent screen. YouTube is separate too: `youtube.readonly` in its own token per account (key + `yt`), asked for from the music card's YouTube tab; it needs *YouTube Data API v3* turned on in the Cloud project. Sign out revokes all three. **Tokens:** `%AppData%\Verti\google\`, encrypted per Windows user with DPAPI.
- **What syncs:** the active account's *primary* calendar (30 days back to 365 ahead, recurring events as single occurrences) and its *default* task list. Plans don't sync.
- **How:** each run pushes local changes (`dirty` counter, `deleted` tombstones) and then pulls. A local edit not yet pushed wins. Rows carry the account email; rows of another account stay local until you switch back. It runs at start-up, every 5 minutes, 3 s after a local edit, and on Sync now. A change Google refuses (a 4xx answer for that item, e.g. an event the owner may not edit) is skipped and stays queued; the run goes on and the status line says how many were refused (`GoogleSync.IsRefused`). An item deleted here while its first push was on its way is deleted at Google too (`MarkPushed` returns false).
- **Limits:** Verti events are single-day. A Google event ending on another day loses its end time here, and a new pushed event without an end gets one hour. Only what was changed here is written back (`GoogleSync.Fill`): an untouched day, time, title or note stays as Google has it, and a moved event keeps its length in days or past midnight. Early reminders are local and don't queue the event (`EventStore.Save`).

## Sync between devices (`Services/DeviceSync.cs`, `Services/DeviceSyncData.cs`)

- **Agreed with the owner (2026-12-15):** he uses Verti on a PC and a laptop. His settings and the data inside cards carry over through his Google account; **layouts stay with each screen**.
- **What carries:** the settings in `DeviceSyncData.SettingRules` (language, themes and own themes, fonts, clock and date, transparency, animations, name, birth date, place, server address, water and diet goals, event reminder, the assistant's speech and voice choices and Claude model) and the tables in `DeviceSyncData.Tables`: plans and milestones, subscriptions, drinks, foods and diet entries, finance items and holdings, and finance prices of past days (plus typed fund prices). **Not:** layouts, monitor, size, hotkeys, photo and music folders, background picture, the AI model connection (backend, server address and model name), passwords, keys and tokens, the music library. Events and to-dos aren't in it: Google Calendar and Tasks already carry them (their local reminder times stay on each device).
- **Where:** Drive's hidden app folder (`drive.appdata` scope, its own token per account, key + `drive`, like YouTube's). Each device writes only its own file, `verti-sync-<device>.json`, `{ v, device, records: { key: { at, d } } }`, and reads the others'. Its own copy and device id are in `%AppData%\Verti\device-sync-<account>.json`, one file per Google account (named by a hash of the email) and never thrown away, so switching to another account and back doesn't make the device start over; an older Verti's single `device-sync.json` moves into its account's file.
- **Merge:** per record, the newest change wins (`at`, ms UTC); a deletion is a record with `d` null, kept a year. Daily rows (drinks, diet entries, finance prices) carry for 400 days (`DeviceSyncData.CarryDays`); older ones stay in each device's `verti.db` and are no longer read, compared or uploaded, and are not deleted anywhere. Another device's file not written for a year is not read (a device that is gone; its rows would come back once the deletions are dropped), and each device writes its file at least monthly. The records are tied to the account's email, so signing in again doesn't make the device start over. A device that joins others gives its first records time 0, so what the others already have wins a clash (the settings); new rows from both sides are kept. A value from another device goes through the same checks as the page's (`SettingRules`, `MainWindow.ParseCustomThemes`).
- **When:** at start-up, every 5 minutes, 5 s after a change (`SyncedEdits` in `MainWindow`), on Sync now, and on switching account, while the switch in Settings → General is on.

## Known risks / open questions

1. **Wallpaper attach on Windows 11 24H2+ is untested.** 24H2 moved the WorkerW under Progman, and wallpaper apps (Wallpaper Engine, Lively) had to be updated for it. Test on the owner's machine. If the window draws over the icons, hides them, or doesn't show, investigate:
   - z-order relative to `SHELLDLL_DefView`
   - whether `WS_EX_LAYERED` is needed
   - how Lively Wallpaper's open-source code handles 24H2
2. **Explorer restarts** (tested on 24H2): our window survives, but its WebView2 is destroyed with Explorer's desktop windows. Every 2 s the host checks the wallpaper still has a live parent; once the desktop is back it attaches again, or, if WebView2 (or the window) is gone, starts a fresh Verti (`ReattachIfLost`, `Relaunch`). The same check re-attaches when Explorer wasn't up yet at start (bottom-window fallback). A live parent is not enough: the check also wants Verti visible and right below the icons, with no other desktop layer over it (`WallpaperHost.Lost`; `PutBack` attaches again and notes why in `error.log`), for login and a monitor coming back on. It also places Verti again when its monitor moved or (re)appeared, e.g. a second monitor coming up after Verti at login (`KeepOnMonitor`). If the page ends up shorter than the window (WPF's stale max-size cap after the screens slept), `LiftSizeCap` fixes it. `Post` ignores a WebView2 that is gone.
3. **Win + Shift + D** and the assistant's **Win + Shift + A** may clash with another app (on the owner's PC Windows refused Win + Shift + A, 2026-12-22). A hotkey Windows refuses to register is taken by the keyboard hook instead (`HookHotkeys` in `Desktop/Hotkey.cs`, asked first in `DesktopKeyboard.Hook`; `MainWindow.TakeHotkey`): the hook sees the key before its holder, so the shortcut works whichever window is in front, and the holder no longer gets it. `error.log` says when that happens. Only a hotkey neither way can have (Win + L, or no hook) is told once in a Windows notification and shown in Settings where it is changed (`hotkeyRefused`); before, a Release build said nothing and the key did nothing. They can be changed in Settings → Layout and Settings → Assistant.
4. **DPI:** positions use physical pixels (PerMonitorV2). Check on mixed-DPI setups.
5. Fonts are bundled in `wwwroot/fonts` (Latin and Latin Extended for Turkish, variable weight 400–600, OFL license in `fonts/OFL.txt`), so it works offline.

## Roadmap (do these in order unless the owner says otherwise)

✅ = done. What is still open is marked **Open**.

1. ✅ **Make it build and run.** `dotnet build`, fix errors, and confirm attach works on the portrait monitor. Show the attach strategy somewhere in debug builds.
2. ✅ **Tray icon** (show edit mode, settings, quit) and **start with Windows**.
3. ✅ **Edit-mode layout:** drag to move and resize widgets on a grid (e.g. gridstack.js, or a small custom grid); add/remove widgets; save the layout per monitor and orientation in `%AppData%\Verti\layouts\`.
4. ✅ **Data layer:** SQLite in the host (Microsoft.Data.Sqlite) for to-dos, plans and events. Move the to-do list off localStorage.
5. ✅ **Plans widget:** goals with milestones and progress bars; milestones can create to-dos.
6. ✅ **Calendar:** local events (create/edit in edit mode), week and month views, then **Google Calendar + Google Tasks sync** (OAuth desktop flow, account switching in Settings). Credentials stay out of git (see `.gitignore`).
7. ✅ **Music:** an SMTC now-playing card with album art and controls (Now playing tab), plus a YouTube tab with playlists in YouTube's embedded player.
8. ✅ **Devices:**
   - ✅ LibreHardwareMonitorLib for GPU and temperatures, plus top processes (PC) and containers (server)
   - ✅ Home server card through the Glances API (address in Settings)
9. ✅ **Photo album:** crossfading slideshow from a chosen folder.
10. ✅ **Settings panel:** match the mockup. Tabs: Appearance, Clock and date, Cards (photo folders, home server), Layout, General (accounts, animations, start-up, language). (Sound was dropped: the music card has the volume.)
    - ✅ **Accounts:** switch / add / sign out
    - ✅ **Appearance:** themes, custom theme editor, Ember after sunset, heading and text fonts, background (picture or Windows wallpaper, background and card transparency), size
    - ✅ **Clock and date:** font, 12/24 h, date format. Since 2026-12-17 the clock is a card (1 × 1 the time, 2 × 1 with
      the weekday and date, 2 × 2 also the greeting and the Next line, which the Agenda card shows instead when it is
      on the same page); the greeting is no card of its own
    - ✅ **Animations:** on/off, follow reduce-motion, pause when fullscreen
    - ✅ **Layout and devices:** hotkey, monitor picker, server address
    - ✅ **General:** start with Windows, language (English / Türkçe)
11. ✅ **Fullscreen detection** to pause animations and polling while games or videos run fullscreen.
12. ✅ **Landscape layouts:** the monitor picker (Settings → Layout and devices), a wide default layout for landscape screens; a move that doesn't fit is refused (`js/layout.js`). Since 2026-12-16 the grid follows the page's text (columns ≥ 220 CSS px, rows of 10 px, as many as fit), and each card has fixed sizes (`PRESETS`, columns × blocks), each drawn to be filled, so cards look right at any Windows scaling and Size. Since 2026-12-17 the rows come in whole blocks, stretched a little so the last ends at the bottom of the screen, and the clock is a card on the same blocks. Since 2026-12-21 the grid takes the columns and blocks whose tile is closest to 232 × 168 CSS px and the contents scale with the tile (`gridFor`, `--tile-zoom`), the edge is 28 px, and the default layout is two pages: the day and the goals on page 1, trackers and machines on page 2 (`defaultPages`). The music card has no 2 × 3 size (owner, 2026-12-21).

### v2.0 (agreed with the owner, 2026-12-06): easy to hard

Plan each step with the owner when it starts; the notes say what is already decided and what is still open. Every new
card: one file in `js/widgets/`, a host store in `verti.db` like `TodoStore`, its messages in the protocol above,
Turkish texts, `SIZES` and default spots in `js/layout.js`, and page tests in `tests/web`.

0. ✅ **Card catalog and pages** (design agreed 2026-12-06). The portrait screen is full with 12 cards and v2 adds about
   7, so first:
   - **Catalog:** layout mode's "Add card" opens the cards grouped by category (Basics: clock;
     Planning: calendar, agenda, week, to-do, plans, reminders; Health: hydration, diet; Money: finance,
     subscriptions; Media: music, photos; Devices: This PC, home server; Personal: astrology). The owner's own cards
     (step 10) follow as "My cards", then "+ New card". Categories only sort
     the catalog: cards are added one at a time (hydration alone, without the other Health cards).
   - **Pages open by themselves:** a new card goes into free space on the page on screen; if it doesn't fit, a new
     page is made for it. A page whose last card is removed goes away.
   - **Each card is on one page at most**; the clock can be on any page. Removing a card (×) puts
     it back in the catalog (this replaces the banner's hidden-card shelf). Each page has its own arrangement,
     made in layout mode, including where (or whether) the clock goes.
   - **Switching is only by the owner, never on a timer:** buttons at the screen's left and right edges (they fade
     in when the pointer is near), the mouse wheel over empty space or the background (over a card it scrolls that
     card), a touchpad's two-finger sideways swipe (a horizontal wheel), and clickable dots at the bottom that show
     how many pages there are and which is on screen. A held mouse drag is not a swipe: on the wallpaper it must keep
     drawing Explorer's selection box.
   - Verti starts on the page it was on. Page names are optional (not built yet).
   - Saved as `{ page, pages: [{ items }] }` in the same file per monitor and orientation; an old file (one list)
     becomes page 1. One wheel gesture turns one page. The YouTube player pauses when its card isn't on screen.
1. ✅ **Hydration tracker** (Health in the catalog). On the card: today against the daily target, this week's days
   (Monday first) as bars with the week's total, two quick-add buttons (250 and 500 ml at first) and Undo. "Set goal" on
   the card sets the target, the buttons' sizes and a reminder (off, or every 30 minutes to 2 hours), a Windows
   notification between 09:00 and 22:00 while under the target. A day starts at midnight. Step 3 may take the reminder
   over.
2. ✅ **Subscription tracker** (Money in the catalog). Weekly, monthly or yearly, each in its own currency; the card
   shows the monthly total per currency and the list by next renewal (marked when within 3 days). No payment log: the
   next date comes from the first payment and the period. A Windows notification the day before a renewal (or on the
   day, if Verti wasn't running). Step 3 may take the reminder over.
3. ✅ **Reminders** (no voice yet), in the to-do card: a bell on a to-do sets a date, time and repeat (once, every day,
   week or month). A Windows notification when it's due; on the card it moves to the top with Snooze (10 minutes), and
   checking it off ends it or moves a repeating one on. Water and subscription reminders keep their own rules.
   Calendar events too: a notification before a timed event starts (Settings → Clock and date, 10 minutes at first),
   at 09:00 for an all-day one, and early ones chosen per event (a day, 2 days, a week, 2 weeks, a month before, at 09:00).
4. ✅ **Local music** (planned with the owner 2026-12-07). A third tab on the music card, "My music", plays
   the owner's music in Verti. Decided: several music folders, added in Settings → Cards like the photo folders;
   browse by artist → album → songs from the files' tags (folder and file name when untagged); search; shuffle and
   repeat; a seek bar; after a restart the last song and position wait, paused. It keeps playing on other pages and
   tabs (only playing YouTube pauses it, and the other way round), and shows up in Windows' media session, so media
   keys and the Now playing tab control it. The host serves the files like the photo folders, with HTTP ranges for
   seeking.
5. ✅ **Finance tracker** (planned with the owner 2026-12-08). Prices and the owner's holdings, all in TRY: the items he
   picks, their price and today's change, a graph per item (week, month or year, one point a day), and what he owns
   (amount, what he paid, when) with its value now and the gain since. Items: currencies and Turkish gold (gram, çeyrek,
   yarım, tam, Cumhuriyet) at market rates from Truncgil's free JSON (unofficial; no history, so Verti keeps its own
   from the day an item is added), crypto from CoinGecko (free, no key; a year of history at once; credit it on the
   card), and funds typed in by hand (TEFAS blocks automated access, checked 2026-12-08).
6. ✅ **Astrology** (planned with the owner 2026-12-08, Personal in the catalog). The sky worked out on this PC, offline, by
   Astronomy Engine (MIT, `js/vendor/astronomy.js`, used through `js/sky.js`; tropical zodiac): the Moon's phase and sign,
   the Sun and planets (Mercury to Saturn) with their signs and retrogrades, and a moon calendar (next new and full moons,
   eclipses). A short daily reading built from that sky against the owner's sun sign (the Moon's sign counted from his,
   its phase, retrogrades, a planet in his sign), from fixed English and Turkish texts; no online horoscope (none free and
   reliable, none in Turkish). Sunrise and sunset from what Verti already knows; with rough times the card offers "Use my location" and "Choose a place" (a city search). Only a birth date, for the sun sign.
7. ✅ **Diet and calorie tracker** (planned with the owner 2026-12-08, Health in the catalog). Calories, protein, carbs and
   fat against a goal he types, by meal (breakfast, lunch, dinner, snacks), and this week's calories as bars. Foods: his
   own (per 100 g or per portion, for home cooking) and Open Food Facts products, found by name or barcode number and
   saved as his own on pick, so they work offline after. No camera barcode scanning, no body-based goal, no weight log;
   only today is listed in full.
8. ✅ **First-run setup** (planned with the owner 2026-12-08, `js/setup.js`). On a new install (no settings.json; the language
   follows Windows') it opens by itself in layout mode's window; Settings → General has "Run setup again" (from the cards
   on the pages; it only adds the cards newly ticked and takes off the ones unticked, back to the catalog, data kept). One screen each: language, name, theme,
   interests (the catalog's groups), their cards (all ticked, untick any), place (the astrology card's city search) and birth
   date if Astrology is picked, then photo and music folders, a Google account and the home server, each only for a card
   picked. Finish puts the clock on page 1 and packs the cards in catalog order, a new page when full.
9. ✅ **Voice assistant** (planned with the owner 2026-12-09; built on branch `wip/v2.0-assistant`, 2026-12-11; that branch is `wip/custom-cards` since 2026-12-25). Spoken (or typed) requests in English or Turkish become
   actions on any card: add, change or remove to-dos, reminders, events, plans, water, diet entries, subscriptions,
   holdings; music; pages. Decided:
   - **Speech in:** Whisper on this PC (Whisper.net), offline. **Start:** a changeable global hotkey and a mic button, plus
     an optional wake word, "Hey Verti" (openWakeWord through ONNX Runtime, off by default; no account, offline).
   - **Understanding:** a small AI model. Default: an open model of about 3–4B run inside Verti (LLamaSharp), one a
     GTX 1080 can run. Settings → Assistant can swap it for another model file, any OpenAI-compatible server (Ollama or
     LM Studio on the home server, OpenRouter, OpenAI) or the Claude API, with a key (DPAPI, like the Glances
     password). Chat subscriptions (Claude Pro, ChatGPT Plus) can't be used: only their APIs.
   - **Models download on first use** (or in the first-run setup) into `%LocalAppData%\Verti\models`, with progress.
   - **A guide file** (`assistant/GUIDE.md`) tells the model what Verti is and its rules. **Each card declares its
     actions** (as tools) in its own widget file, so a new card brings its own; the model can only call those, and
     they go through the same checks as the card's buttons. Removing has Undo.
   - **Reply:** a line on screen (what was heard, what was done, Undo) and spoken by a Windows voice (a setting turns
     the voice off).
   - **Built:** Win + Shift + A (Settings → Assistant), the mic button at the bottom right; Whisper large-v3-turbo (q8_0, ~870 MB; small until 2026-12-18, which misheard Turkish too often)
     on the graphics card through Vulkan (the first discrete one, `Assistant/VulkanDevices.cs`: device 0 can be a laptop's
     processor graphics, 30 times slower), with flash attention, else the CPU; the built-in model is Qwen3 4B Instruct 2507 (Q4_K_M, ~2.5 GB)
     through LLamaSharp (Vulkan, else CPU), kept to the offered actions by a grammar; the Claude API through Anthropic's
     C# SDK (`claude-opus-5-5` at first, with its server-side fallback). Models unload after 10 idle minutes. An Undo for
     a removed to-do, event or plan adds a copy (a new id), as Google may already have the deletion.
   - **After the owner's first test (2026-12-11):** his PC has an RTX 4070 Ti (12 GB), not a GTX 1080. The built-in model
     keeps one context: the guide and the actions are read once (also ahead, while he speaks or types) and each round
     only reads what is new. Listening ends 1.2 s after a pause (0.8 s until 2026-12-18, which cut off words after a short pause). The panel's bars follow the microphone while it
     listens and ripple while it works. Replies may use simple Markdown. Spoken replies use Piper voices (sherpa-onnx
     1.13, the last with espeak-ng; Turkish Fahrettin and English Ryan at first, ~65 MB each, downloaded), since his
     Windows has no Turkish voice; the Windows voice stays an option.
   - **"Hey Verti" (2026-12-22):** its own openWakeWord model ships as `Assets/hey_verti.onnx` (wake `verti`), next to
     "Hey Jarvis" and an own `.onnx`. Trained on synthetic speech (English and Turkish pronunciations); on such clips it
     heard 94-98% clean, 65-76% with noise, with 0.28 false wakes an hour; near-misses ("hey birdie", "hey dirty") fire
     12-19% of the time. **Still open:** not tried with a real microphone. The first-run setup doesn't download the models yet (they come
     on first use, or Settings → Assistant → Download now). Not yet tried on the owner's PC (mic, GTX 1080, voices).
   - **Connect-only (owner, 2026-12-22):** the built-in model and the own model file are gone (LLamaSharp too), and
     the idea of training a small model for Verti is dropped: a model that small can't be relied on. Verti runs no AI
     model; the owner connects one in Settings → Assistant, "Connect to": Claude, OpenAI, Google Gemini, OpenRouter,
     Ollama or LM Studio on this PC, or another server or agent (anything that speaks OpenAI's chat completions with
     tools), with "Test connection". A new install starts not connected. What is above about the built-in model is
     history. Speech in (Whisper), the voices (Piper) and the wake word still run on this PC.

10. **Custom cards: built, but left out of 2.0** (owner, 2026-12-25: "leave the custom cards for later versions").
    One switch, `Features.CustomCards` in `Services/Features.cs` (false): the host then gives the page no
    `window.vertiCustomCards` (`js/features.js`), ignores the custom card messages (`Features.Off`) and cuts the
    marked parts out of the assistant's guide (`<!-- custom-cards -->` in `assistant/GUIDE.md`). The page shows no
    "+ New card" or "My cards", builds no custom card and offers the assistant none of the `my_card_…` actions.
    Cards made before stay in `verti.db`, still go between devices, and keep their places in the saved layout
    (`parked` in `js/layout.js`). To bring the part back, set the switch to true; nothing was removed. Work on it goes on
    on branch `wip/custom-cards` (the former `wip/v2.0-assistant`, renamed 2026-12-25; it is from before 2.0, so bring
    `main` into it first) for a later version. The page
    tests run it switched on in a run of their own ("custom cards", `?custom=1`), the other runs test Verti as
    it ships. What follows describes the part as built. (Designed with the owner 2026-12-22; the visual: https://claude.ai/artifact/CXHyMVcrTpnjb2RCZ3N498). A card
    of the owner's own is a **recipe**: a name, a source and one of Verti's views. Never code or free HTML, not later
    either (owner's decision): the host checks every recipe and the page shows its texts as text.
    - ✅ **A: recipes, views for the owner's own data, the form.** Layout mode's "Add card" ends in "+ New card": a name,
      a kind (Progress: a number a day against a goal, with a quick add; Streak: a tick a day; Chart: a logged number
      as a line over 30 days; Countdown: the days to or since a date) and a live preview. The card waits in the
      catalog's "My cards" like any other; a pencil on it in layout mode changes or deletes it (its kind stays). The
      assistant can read and log them (`my_cards`, `my_card_log`). The Number, List and Text views come with the sources
      that fill them (B).
    - ✅ **A command on this PC** (agreed 2026-12-22): kind "Command" in the form: one command line, run once and kept
      running or again every 5 seconds to an hour, shown as a log (newest lines, 14 px) or as a picture made of text
      that is scaled to the card (ASCII art, animations), on any size up to the largest the owner picks (4 × 4). A
      command never runs until the owner said yes to that exact line in a Windows dialog, on that PC; the card shows
      the command and "Allow…" until then. It runs without admin, only while its card is on the page on screen, not in
      fullscreen.
    - ✅ **Animations** (owner, 2026-12-22, after a picture of Unicode braille animations): kind "Animation" in the
      form: one of 18 animations made of braille dots (braille, orbit, breathe, snake, fill sweep, diagonal swipe,
      scan, pulse, cascade, columns, scan line, checkerboard, rain, sparkle, wave rows, helix, braille wave, DNA),
      drawn by the page itself (`js/braille.js`: each style is a rule for which dot is lit at which tick, so any
      card size up to the largest picked is filled), about 10 pictures a second, still while animations are off or
      a fullscreen app runs. No command, so nothing to allow. The assistant makes these when asked for an
      animation, not a command that prints one.
    - ✅ **C: the assistant makes and changes cards** (`my_card_make`): it fills the same form in and opens it with the
      preview; the owner presses the button, and a command still waits for Allow. It can't save, delete or allow.
    - **E: cards the assistant builds** (owner, 2026-12-22: recipes can't do something new, like a stream control, a
      recorder or an equalizer; those are examples, never features to build in). The assistant writes a card as code;
      it runs in a closed box and reaches outside only through keys the owner allows once. ✅ The fundamentals: the
      box, the card kit, a card's own data, "This card stopped" (see "Cards the assistant builds"). ✅ The assistant writes and changes a card, with a preview the owner adds it from (`my_card_build`, `my_card_code`). **Open:** those tools offered over MCP,
      libraries from long-established packages of the official registry, the keys, and a built card's data between devices.
    - **Open: B** web addresses (JSON) and RSS feeds fetched by the host: a new address needs the owner's OK once; keys
      typed by the owner, DPAPI, never shown to the AI or put in a shared recipe. **D** import and share a recipe file,
      a gallery of ready recipes. The assistant placing a card at a named spot ("bottom left"): today it goes into
      free space.

## Conventions

- C#: file-scoped namespaces, nullable enabled, no new NuGet packages without a reason in the commit message.
- JS: plain ES modules, no framework and no build step unless the owner agrees. One file per widget in `wwwroot/js/widgets/`.
- All colors come from theme tokens; no hard-coded colors in widgets. Bars and progress are neutral (`--meter`); the accent is for what is now (today, the Agenda's Next line, what plays, a due reminder) and for warnings (`.meter.high`, a renewal within 3 days).
- A card is drawn for a 232 × 168 CSS px tile and may be zoomed 88–125% (`--tile-zoom`, CSS `zoom` on `.card`): inside a card, `getBoundingClientRect` is in screen px and `offset…`/`client…` in the card's own, so don't mix them (multiply by `currentCSSZoom`).
- A list in a card fills the room it has and fades at its foot while more is below (`js/lists.js`, `LISTS`); only a 1-block card, which can't scroll, shows whole rows and "+N more". Don't hold a scrolling list shorter than its room: the owner wants no unused space in a card (2026-12-21).
- `index.html?demo` shows the page with sample data in a plain browser (`js/demo.js`); keep it working when a card's messages change.
- Dropdowns, dates and times: write a plain `<select>`, `<input type="date">` or `<input type="time">`. `js/pickers.js` hides it (it keeps the value and fires `input`/`change` as before) and shows a themed button with an in-page, animated popup, since Chromium's own popups open behind the desktop icons on the wallpaper. Markup added after start-up needs `initPickers(root)`.
- Scrolling inside a card: give the element `overflow-y: auto` and add its selector to `SCROLLERS` in `js/scrollbars.js`, which swaps Chromium's thin scrollbar for Verti's own (a 20 px strip to press with the thumb in it; drag the thumb or press the strip). As wallpaper a press on Chromium's scrollbar never arrives (`vertiClickable`), so a list without it only scrolls with the wheel.
- The page has a content security policy (the `<meta>` at the top of `index.html`): its own files only, plus YouTube's player frame, Open-Meteo's place search and the host's photo and music addresses. Scripts come from Verti's own files only: YouTube's player is a frame the page drives with messages (`js/youtube-frame.js`), and its IFrame API script is not loaded, since it would run with all the page's powers. No inline `<script>`, `on…=` or `style="…"` in markup (set styles through `element.style`); a new outside address is added to the policy. The page tests run under it and fail on anything it refuses.
- Accessible markup: real `<button>`, `<label>`, `aria-label` on icon buttons.
- Commit in small steps with clear messages.

## Git

Private repo: https://github.com/berkaygidirisli/Verti (`main`; releases tagged `v1.0`, `v1.0.1`, `v1.1`, `v2.0`; the version is `<Version>` in `Verti.App.csproj`, the notes are `docs/RELEASE-NOTES-2.0.md`; `tools/make-installer.ps1` makes the installer from `installer/Verti.iss`, on a PC that has the Google client file). License: PolyForm Noncommercial 1.0.0. Never commit secrets (Google client file, tokens, passwords). The owner's daily copy is a Release build in `%LOCALAPPDATA%\Programs\Verti` (`dotnet publish -c Release`); running a Debug build re-points start with Windows at it.
