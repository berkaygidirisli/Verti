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

/// <summary>What the cards need from the host besides their messages: photos and music served, prices and the server polled, reminders shown.</summary>
public partial class MainWindow
{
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
        // A built card's box and files (CardBox): the kit from Verti's own folder, the card's code from the store.
        if (e.Request.Uri.StartsWith(CardBox.Origin, StringComparison.OrdinalIgnoreCase))
        {
            var file = CardBox.Answer(e.Request.Uri, Path.Combine(AppContext.BaseDirectory, "wwwroot"), id => id == CustomCardStore.DraftId ? _draftCard : _custom.All().FirstOrDefault(c => c.Id == id && c.View == "app"));
            e.Response = file is null ? env.CreateWebResourceResponse(null, 404, "Not Found", CardBox.Headers("text/plain"))
                : env.CreateWebResourceResponse(new MemoryStream(file.Value.Body), 200, "OK", CardBox.Headers(file.Value.Type));
            return;
        }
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
}
