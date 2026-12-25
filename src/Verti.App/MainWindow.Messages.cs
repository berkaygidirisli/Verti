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

/// <summary>The page's messages (the protocol in CLAUDE.md): each one checked and answered.</summary>
public partial class MainWindow
{
    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        // Only Verti's own page gives orders (save settings, set the clipboard, keep a key, quit): not a frame from
        // elsewhere, such as YouTube's player.
        if (!IsOwnPage(e.Source)) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        root.TryGetProperty("data", out var data);
        if (type is not null && Features.Off(type)) return; // a part left out of this release (custom cards)

        switch (type)
        {
            case "ready":
                Post("settings", SettingsMessage());
                Post("mode", new { edit = _editMode, attach = AttachForUi });
                SendStats();
                Post("customCards", _custom.State(DateTime.Now)); // before the layout, which places them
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

            case "mediaSeek" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("positionMs", out var seekTo) && seekTo.ValueKind == JsonValueKind.Number && seekTo.TryGetDouble(out var seekMs) && double.IsFinite(seekMs) && seekMs >= 0 && seekMs <= 86_400_000)
                    _media.Seek((long)seekMs);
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
                    _settings.MonitorId = chosen.Id == "" ? null : chosen.Id;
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

            case "getCustomCards":
                Post("customCards", _custom.State(DateTime.Now));
                break;

            case "saveCustomCard":
                var customOld = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("id", out var savedId) && savedId.ValueKind == JsonValueKind.String
                    ? _custom.All().FirstOrDefault(c => c.Id == savedId.GetString()) : null;
                if (!CustomCardStore.TryParse(data, out var custom, customOld) || !_custom.Save(custom)) DebugLog.Write("rejected an invalid custom card from the UI");
                Post("customCards", _custom.State(DateTime.Now));
                RunCommands();
                break;

            case "deleteCustomCard" when data.ValueKind == JsonValueKind.Object:
                if (data.TryGetProperty("id", out var customId) && customId.ValueKind == JsonValueKind.String)
                    _custom.Delete(customId.GetString()!);
                Post("customCards", _custom.State(DateTime.Now));
                RunCommands();
                break;

            // The command cards on the page on screen: only their commands run.
            case "showCommands" when data.ValueKind == JsonValueKind.Object && data.TryGetProperty("ids", out var shown) && shown.ValueKind == JsonValueKind.Array:
                _shownCommands = shown.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.String).Select(i => i.GetString()!).Take(CustomCardStore.MaxCards).ToHashSet();
                RunCommands();
                break;

            // The owner is asked here, in a window of Windows that shows the whole command: the page only asks for the
            // question, so nothing that writes recipes (the assistant, another device) can answer it.
            case "allowCommand" when data.ValueKind == JsonValueKind.Object && data.TryGetProperty("id", out var allowId) && allowId.ValueKind == JsonValueKind.String:
                if (_custom.All().FirstOrDefault(c => c.Id == allowId.GetString() && c.View == "terminal") is { } ask
                    && System.Windows.MessageBox.Show(
                        Strings.T("Run this command on this PC?") + "\n\n" + ask.Command + "\n\n" + Strings.T("The card \"{0}\" runs it as you, without administrator rights, while the card is on screen.", ask.Name),
                        "Verti", System.Windows.MessageBoxButton.YesNo, System.Windows.MessageBoxImage.Warning, System.Windows.MessageBoxResult.No) == System.Windows.MessageBoxResult.Yes)
                    _custom.Allow(ask.Id, ask.Command);
                Post("customCards", _custom.State(DateTime.Now));
                RunCommands();
                break;

            case "runCommand" when data.ValueKind == JsonValueKind.Object && data.TryGetProperty("id", out var runId) && runId.ValueKind == JsonValueKind.String:
                _commands.Restart(runId.GetString()!);
                break;

            // The assistant wrote a card: the owner sees it run in the preview's box before it is saved. Kept in
            // memory only, and served to that box under CustomCardStore.DraftId.
            case "previewCard":
                _draftCard = CustomCardStore.ParseDraft(data);
                if (_draftCard is null) DebugLog.Write("rejected an invalid card draft from the UI");
                break;

            // A built card's code, for the assistant to change it (the page doesn't keep it).
            case "getCardCode" when data.ValueKind == JsonValueKind.Object && data.TryGetProperty("id", out var codeId) && codeId.ValueKind == JsonValueKind.String:
                var coded = _custom.All().FirstOrDefault(c => c.Id == codeId.GetString() && c.View == "app");
                Post("cardCode", new { id = codeId.GetString(), code = coded?.Code, style = coded?.Style });
                break;

            // A built card keeps its own data. No answer: the page has it already.
            case "saveCardData" when data.ValueKind == JsonValueKind.Object:
                if (!(data.TryGetProperty("id", out var dataId) && dataId.ValueKind == JsonValueKind.String
                      && data.TryGetProperty("data", out var cardData) && cardData.ValueKind == JsonValueKind.String
                      && _custom.SaveData(dataId.GetString()!, cardData.GetString()!)))
                    DebugLog.Write("rejected a built card's data from the UI");
                break;

            case "logCustom":
                if (!CustomCardStore.TryParseLog(data, DateTime.Now, out var logId, out var logDay, out var logValue) || !_custom.Log(logId, logDay, logValue))
                    DebugLog.Write("rejected an invalid custom card value from the UI");
                Post("customCards", _custom.State(DateTime.Now));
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
        "deleteHolding", "setFundPrice", "saveAssistant", "saveCustomCard", "deleteCustomCard", "logCustom",
    ];
}
