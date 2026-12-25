using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using Verti.Desktop;
using Verti.Services;

namespace Verti.Tests;

/// <summary>The only thing between the page and the rest of the disk: photo URLs must stay inside a chosen folder.</summary>
public sealed class PhotoLibraryTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("verti-test").FullName;
    private readonly string _photos, _secret;

    public PhotoLibraryTests()
    {
        _photos = Directory.CreateDirectory(Path.Combine(_root, "Photos")).FullName;
        File.WriteAllText(Path.Combine(_photos, "a b.jpg"), "x");
        File.WriteAllText(Path.Combine(_photos, "notes.txt"), "x");
        // A sibling whose name starts like the photo folder: a plain prefix check would let it through.
        var sibling = Directory.CreateDirectory(Path.Combine(_root, "Photos2")).FullName;
        _secret = Path.Combine(sibling, "secret.jpg");
        File.WriteAllText(_secret, "x");
    }

    public void Dispose() => Directory.Delete(_root, recursive: true);

    private (string Path, string Type)? Resolve(string rest) => PhotoLibrary.Resolve(PhotoLibrary.Origin + rest, [_photos]);

    [Fact]
    public void ServesAnImageInTheFolder() => Assert.Equal(Path.Combine(_photos, "a b.jpg"), Resolve("0/a%20b.jpg")?.Path);

    [Theory]
    [InlineData("0/../Photos2/secret.jpg")]
    [InlineData("0/%2e%2e/Photos2/secret.jpg")]
    [InlineData("0/..%2FPhotos2%2Fsecret.jpg")]
    [InlineData("0/..%5CPhotos2%5Csecret.jpg")]
    public void RefusesAnythingOutsideTheFolder(string rest) => Assert.Null(Resolve(rest));

    [Fact]
    public void RefusesAbsolutePaths() => Assert.Null(Resolve("0/" + Uri.EscapeDataString(_secret)));

    [Theory]
    [InlineData("0/notes.txt")] // not an image
    [InlineData("1/a%20b.jpg")] // no such folder
    [InlineData("-1/a%20b.jpg")]
    [InlineData("0/missing.jpg")]
    public void RefusesTheRest(string rest) => Assert.Null(Resolve(rest));

    [Fact]
    public void ListsOnlyImages() => Assert.Equal([PhotoLibrary.Origin + "0/a%20b.jpg"], PhotoLibrary.List([_photos]));
}

/// <summary>Songs are served like photos (only inside a chosen folder), in byte ranges so the player can seek.</summary>
public sealed class MusicLibraryTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("verti-test").FullName;
    private readonly string _music, _song;

    public MusicLibraryTests()
    {
        _music = Directory.CreateDirectory(Path.Combine(_root, "Music", "Some Album")).FullName;
        _song = Path.Combine(_music, "a b.mp3");
        File.WriteAllBytes(_song, Enumerable.Range(0, 100).Select(i => (byte)i).ToArray()); // not real audio: no tags
        File.WriteAllText(Path.Combine(_music, "cover.jpg"), "x");
        File.WriteAllText(Path.Combine(_root, "secret.mp3"), "x");
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public void ResolvesSongsAndCoversInsideTheFolder()
    {
        string[] folders = [_music];
        Assert.Equal((_song, "audio/mpeg"), MusicLibrary.Resolve(MusicLibrary.Origin + "0/a%20b.mp3", folders));
        Assert.Equal(_song, MusicLibrary.ResolveArt(MusicLibrary.ArtOrigin + "0/a%20b.mp3", folders));
        Assert.Null(MusicLibrary.Resolve(MusicLibrary.Origin + "0/cover.jpg", folders)); // not a song
        Assert.Null(MusicLibrary.Resolve(MusicLibrary.Origin + "0/../../secret.mp3", folders));
        Assert.Null(MusicLibrary.ResolveArt(MusicLibrary.ArtOrigin + "0/..%2F..%2Fsecret.mp3", folders));
        Assert.Null(MusicLibrary.Resolve(MusicLibrary.ArtOrigin + "0/a%20b.mp3", folders)); // a cover URL isn't a song
    }

    [Theory]
    [InlineData(null, 200, 0, 99)]
    [InlineData("bytes=0-", 206, 0, 99)]
    [InlineData("bytes=10-19", 206, 10, 19)]
    [InlineData("bytes=90-500", 206, 90, 99)] // an end past the file stops at its end
    [InlineData("bytes=-5", 206, 95, 99)]
    [InlineData("bytes=0-1,5-6", 200, 0, 99)] // several ranges: the whole file
    [InlineData("bytes=100-", 416, 0, -1)]
    [InlineData("bytes=20-10", 416, 0, -1)]
    public void ServesTheRangeAskedFor(string? range, int status, int first, int last)
    {
        var (body, code, _, headers) = MusicLibrary.Serve(_song, "audio/mpeg", range);
        Assert.Equal(status, code);
        if (status == 416)
        {
            Assert.Null(body);
            Assert.Contains("Content-Range: bytes */100", headers);
            return;
        }
        using var copy = new MemoryStream();
        using (body) body!.CopyTo(copy);
        Assert.Equal(Enumerable.Range(first, last - first + 1).Select(i => (byte)i).ToArray(), copy.ToArray());
        Assert.Contains($"Content-Length: {last - first + 1}", headers);
        if (status == 206) Assert.Contains($"Content-Range: bytes {first}-{last}/100", headers);
    }

    [Fact]
    public async Task ListsSongsOnceAndNamesUntaggedOnesAfterTheirFile()
    {
        using var library = new MusicLibrary(Path.Combine(_root, "verti.db"));
        // The album folder is also inside the other chosen folder: its song must still be listed once.
        var tracks = await library.Scan([Path.Combine(_root, "Music"), _music]);
        var track = Assert.Single(tracks);
        Assert.Equal(MusicLibrary.Origin + "0/Some%20Album/a%20b.mp3", track.Url);
        Assert.Equal(("a b", "Some Album", ""), (track.Title, track.Album, track.Artist));
        Assert.Equal(("", 0), (track.Genre, track.Year));
        Assert.Equal(new DateTimeOffset(File.GetCreationTimeUtc(_song)).ToUnixTimeMilliseconds(), track.Added);

        File.Delete(_song); // a second scan reads the table and drops what is gone
        Assert.Empty(await library.Scan([_music]));
    }

    [Fact]
    public async Task ReadsGenresOfATableFromBeforeThem()
    {
        var db = Path.Combine(_root, "verti.db");
        using (var old = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={db}"))
        {
            old.Open();
            using var cmd = old.CreateCommand();
            cmd.CommandText = """
                CREATE TABLE tracks (path TEXT PRIMARY KEY, size INTEGER NOT NULL, modified INTEGER NOT NULL, title TEXT NOT NULL,
                  artist TEXT NOT NULL, album_artist TEXT NOT NULL, album TEXT NOT NULL, number INTEGER NOT NULL, duration_ms INTEGER NOT NULL);
                INSERT INTO tracks VALUES ($path, $size, $modified, 'Old title', '', '', 'Old album', 0, 0);
                """;
            var info = new FileInfo(_song);
            cmd.Parameters.AddWithValue("$path", _song);
            cmd.Parameters.AddWithValue("$size", info.Length);
            cmd.Parameters.AddWithValue("$modified", info.LastWriteTimeUtc.Ticks);
            cmd.ExecuteNonQuery();
        }
        using var library = new MusicLibrary(db);
        var track = Assert.Single(await library.Scan([_music]));
        Assert.Equal(("a b", ""), (track.Title, track.Genre)); // read again, though the file is unchanged
    }
}

public sealed class MediaNameTests
{
    [Theory]
    [InlineData("msedgewebview2.exe", "Verti")] // My music playing in Verti itself
    [InlineData("MSEdge", "Edge")]
    [InlineData("Brave.DB32KZSFNC2IPUHHKYCRROBXSU", "Brave")]
    public void NamesThePlayer(string aumid, string name) => Assert.Equal(name, MediaService.AppName(aumid));

    [Theory]
    [InlineData("msedgewebview2.exe", "msedgewebview2")] // Verti's own sound, not the Edge browser's
    [InlineData("MSEdge", "msedge")]
    [InlineData("Brave.DB32KZSFNC2IPUHHKYCRROBXSU", "brave")]
    public void FindsThePlayersProcess(string aumid, string process) => Assert.Equal(process, MediaService.ProcessOf(aumid));

    private static string? Pick(string? shown, string[] sessions, string[] playing, string? current) =>
        MediaService.Pick(shown, sessions, playing, () => current);

    [Fact]
    public void StaysWithTheShownPlayerUntilAnotherPlays()
    {
        Assert.Equal("a", Pick("a", ["a", "b"], [], "b"));         // paused, nothing else playing: stays
        Assert.Equal("a", Pick("a", ["b", "a"], ["b", "a"], "b")); // both playing: stays
        Assert.Equal("b", Pick("a", ["a", "b"], ["b"], "a"));      // it is paused and another plays: moves
    }

    [Fact]
    public void PicksAPlayerWhenTheShownOneIsGone()
    {
        Assert.Equal("c", Pick("a", ["b", "c"], ["c"], "b"));  // the one playing first
        Assert.Equal("b", Pick("a", ["c", "b"], [], "b"));     // else Windows' current one
        Assert.Equal("c", Pick(null, ["c", "b"], [], null));   // else any
        Assert.Null(Pick("a", [], [], null));                  // none left
    }

    [Fact]
    public void AsksWindowsForItsCurrentPlayerOnlyWhenNeeded()
    {
        var asked = 0;
        MediaService.Pick("a", ["a"], [], () => { asked++; return "a"; });
        MediaService.Pick<string>(null, ["a", "b"], ["b"], () => { asked++; return "a"; });
        Assert.Equal(0, asked);
    }
}

/// <summary>The finance card's sources (saved answers, so no network) and its store.</summary>
public sealed class FinanceTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement;

    [Fact]
    public void AYearOfPricesGoesInAtOnce()
    {
        using var store = new FinanceStore(_db);
        var first = new DateTime(2026, 1, 1);
        store.SetPrices("crypto:bitcoin", Enumerable.Range(0, 300).Select(i => (first.AddDays(i), 100.0 + i)));
        var history = store.History("crypto:bitcoin", first, first.AddDays(299));
        Assert.Equal(300, history.Count);
        Assert.Equal(399, history[^1].Price);
    }

    [Fact]
    public void ReadsTruncgilsTurkishNumbers()
    {
        var rates = FinanceService.ParseTruncgil("""
            {"Update_Date":"2026-12-08 00:15:02","USD":{"Alış":"50,9945","Tür":"Döviz","Satış":"51,0136","Değişim":"%0,00"},
             "gram-altin":{"Satış":"6.195,07","Tür":"Altın","Değişim":"%-0,09","Alış":"6.194,20"},"odd":{"Alış":"-"}}
            """);
        Assert.Equal(["USD", "gram-altin"], rates.Keys); // "Update_Date" and a price that is not a number are left out
        Assert.Equal((50.9945, 0.0), (rates["USD"].Price, rates["USD"].Change!.Value));
        Assert.Equal((6194.2, -0.09), (rates["gram-altin"].Price, rates["gram-altin"].Change!.Value));
    }

    [Fact]
    public void ReadsCoinGecko()
    {
        var prices = FinanceService.ParseCoinPrices("""{"bitcoin":{"try":2426815,"try_24h_change":-1.5},"gone":{}}""");
        Assert.Equal((2426815.0, -1.5), (prices["bitcoin"].Price, prices["bitcoin"].Change!.Value));
        Assert.False(prices.ContainsKey("gone"));

        var noon = new DateTimeOffset(DateTime.Today.AddDays(-1).AddHours(12)).ToUnixTimeMilliseconds();
        var history = FinanceService.ParseCoinHistory($$"""{"prices":[[{{noon}},100],[{{noon + 3_600_000}},110],[{{noon + 86_400_000}},120]]}""");
        Assert.Equal([(DateTime.Today.AddDays(-1), 110.0), (DateTime.Today, 120.0)], history); // the day's last price

        var found = FinanceService.ParseCoinSearch("""{"coins":[{"id":"bitcoin","name":"Bitcoin","symbol":"BTC"},{"id":"","name":"x"}],"exchanges":[]}""");
        Assert.Equal([("bitcoin", "Bitcoin", "BTC")], found);
    }

    [Fact]
    public void KeepsOnePricePerDayAndForgetsAnItemWithItsHoldings()
    {
        using var store = new FinanceStore(_db);
        Assert.True(FinanceStore.TryParseItem(Json("""{"kind":"gold","code":"gram-altin","name":"Gram gold"}"""), out var gold));
        Assert.True(store.Add(gold));
        Assert.False(store.Add(gold));
        var today = DateTime.Today;
        store.SetPrice(gold.Id, today.AddDays(-1), 6000, null, today.AddDays(-1));
        store.SetPrice(gold.Id, today, 6100, 0.5, today);
        store.SetPrice(gold.Id, today, 6194.2, -0.09, today); // a later poll the same day
        Assert.Equal([6000, 6194.2], store.History(gold.Id, today.AddDays(-6), today).Select(p => p.Price));

        Assert.True(FinanceStore.TryParseHolding(Json("""{"id":"h1","item":"gold:gram-altin","amount":10,"cost":55000.5,"date":"2026-01-02"}"""), today, out var h));
        store.SaveHolding(h);
        var state = JsonSerializer.Serialize(store.State(null), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("\"price\":6194.2,\"change\":-0.09", state);
        Assert.Contains("\"amount\":10,\"cost\":55000.5", state);

        store.Delete(gold.Id);
        Assert.Empty(store.Items());
        Assert.Empty(store.Holdings());
        Assert.Empty(store.History(gold.Id, today.AddDays(-6), today));
    }

    [Fact]
    public void AFundPriceTypedInChangesAgainstTheOneBefore()
    {
        using var store = new FinanceStore(_db);
        Assert.True(FinanceStore.TryParseItem(Json("""{"kind":"fund","code":"TTE","name":"TTE"}"""), out var fund));
        store.Add(fund);
        var today = DateTime.Today;
        store.SetManualPrice(fund.Id, today.AddDays(-3), 2, today);
        store.SetManualPrice(fund.Id, today, 2.5, today);
        Assert.Equal(25, store.History(fund.Id, today, today).Single().Change!.Value, 6);
    }

    [Theory]
    [InlineData("""{"kind":"currency","code":"USD","name":"US dollar"}""", true)]
    [InlineData("""{"kind":"currency","code":"TRY","name":"Lira"}""", false)] // everything is in TRY already
    [InlineData("""{"kind":"currency","code":"usd","name":"x"}""", false)]
    [InlineData("""{"kind":"gold","code":"bilezik","name":"x"}""", false)] // not one the card offers
    [InlineData("""{"kind":"crypto","code":"bitcoin&x=1","name":"x"}""", false)] // goes into a URL
    [InlineData("""{"kind":"fund","code":"TTE","name":""}""", false)]
    [InlineData("""{"kind":"stock","code":"THYAO","name":"x"}""", false)]
    public void ChecksItemsFromThePage(string json, bool valid) => Assert.Equal(valid, FinanceStore.TryParseItem(Json(json), out _));

    [Theory]
    [InlineData("""{"id":"h","item":"crypto:bitcoin","amount":0.05,"cost":120000,"date":"2026-01-01"}""", true)]
    [InlineData("""{"id":"h","item":"crypto:bitcoin","amount":0,"cost":1,"date":"2026-01-01"}""", false)]
    [InlineData("""{"id":"h","item":"crypto:bitcoin","amount":1,"cost":1.005,"date":"2026-01-01"}""", false)]
    [InlineData("""{"id":"h","item":"crypto:bitcoin","amount":1,"cost":1,"date":"2999-01-01"}""", false)] // in the future
    [InlineData("""{"id":"h","item":"crypto:bitcoin","amount":"1","cost":1,"date":"2026-01-01"}""", false)]
    public void ChecksHoldingsFromThePage(string json, bool valid) =>
        Assert.Equal(valid, FinanceStore.TryParseHolding(Json(json), new DateTime(2026, 12, 8), out _));
}

public sealed class TypingTests
{
    [Theory]
    [InlineData('^', "a", "â")]
    [InlineData('^', "I", "Î")]
    [InlineData('¨', "u", "ü")]
    [InlineData('´', "e", "é")]
    [InlineData('^', " ", "^")]  // accent + space = the accent itself
    [InlineData('^', "k", "^k")] // no such letter: both, as Windows does
    public void ComposesAnAccentWithTheNextKey(char dead, string next, string expected) =>
        Assert.Equal(expected, DesktopKeyboard.Compose(dead, next));

    [Theory]
    [InlineData(0x2C, false, true)]  // PrintScreen
    [InlineData(0x90, false, true)]  // Num Lock
    [InlineData(0xAD, false, true)]  // volume mute
    [InlineData(0xB3, false, true)]  // media play/pause
    [InlineData(0x1B, true, true)]   // Ctrl (+ Shift) + Esc: Start, Task Manager
    [InlineData(0x1B, false, false)] // Esc alone is the text field's
    [InlineData(0x41, true, false)]  // Ctrl + A is Verti's
    [InlineData(0x44, true, false)]  // Ctrl + D would delete the selected desktop icon
    [InlineData(0x41, false, false)] // a letter
    [InlineData(0x08, false, false)] // Backspace
    public void KeysATextFieldHasNoUseForStayWithWindows(uint vk, bool ctrl, bool stays) =>
        Assert.Equal(stays, DesktopKeyboard.StaysWithWindows(vk, ctrl));

    [Theory]
    [InlineData("""{"open":true,"rect":{"x":632,"y":1708,"w":420,"h":120}}""", true)]
    [InlineData("""{"open":false,"rect":{"x":632,"y":1708,"w":420,"h":120}}""", false)] // closed
    [InlineData("""{"open":true,"rect":{"x":900,"y":1708,"w":420,"h":120}}""", false)]  // off the monitor's edge
    [InlineData("""{"open":true,"rect":{"x":-5,"y":10,"w":420,"h":120}}""", false)]
    [InlineData("""{"open":true,"rect":{"x":0,"y":0,"w":20,"h":10}}""", false)]         // no panel is that small
    [InlineData("""{"open":true,"rect":{"x":"1","y":0,"w":420,"h":120}}""", false)]
    [InlineData("""{"open":true}""", false)]
    [InlineData("""[]""", false)]
    public void TheAssistantsPanelAboveOtherWindowsGoesOnlyWhereThePagesPanelCanBe(string json, bool shown)
    {
        var monitor = new Verti.Native.Win32.RECT { Left = 2560, Top = -200, Right = 3640, Bottom = 1719 };
        using var doc = JsonDocument.Parse(json);
        var place = AssistantFloat.Place(doc.RootElement, monitor);
        Assert.Equal(shown, place is not null);
        if (place is { } p) Assert.Equal((3192, 1508, 3612, 1628), (p.Left, p.Top, p.Right, p.Bottom));
    }

    [Theory]
    [InlineData("""{"name":"close"}""", "close", null)]
    [InlineData("""{"name":"ask","text":"  add milk "}""", "ask", "add milk")]
    [InlineData("""{"name":"ask","text":"   "}""", null, null)]
    [InlineData("""{"name":"ask"}""", null, null)]
    [InlineData("""{"name":"quit"}""", null, null)] // not one of the panel's
    [InlineData("""{"name":5}""", null, null)]
    [InlineData("""null""", null, null)]
    public void WhatThePanelAboveOtherWindowsMayAskIsChecked(string json, string? name, string? text)
    {
        using var doc = JsonDocument.Parse(json);
        var action = AssistantFloat.ParseAction(doc.RootElement);
        Assert.Equal((name, text), (action?.Name, action?.Text));
        Assert.Null(AssistantFloat.ParseAction(JsonDocument.Parse($$"""{"name":"ask","text":"{{new string('a', 1001)}}"}""").RootElement));
    }

    [Fact]
    public void AHotkeyWindowsRefusedIsTakenByTheHookOncePerPressWithExactlyItsModifiers()
    {
        var keys = new HookHotkeys();
        var runs = 0;
        Assert.False(keys.Any);
        keys.Set(2, Hotkey.Win | Hotkey.Shift, 0x41, () => runs++);
        Assert.True(keys.Any);

        Assert.False(keys.Take(0x41, true, Hotkey.Win, out var run));                 // Win + A is Windows'
        Assert.False(keys.Take(0x41, true, Hotkey.Win | Hotkey.Shift | Hotkey.Ctrl, out run));
        Assert.False(keys.Take(0x44, true, Hotkey.Win | Hotkey.Shift, out run));      // another key
        Assert.False(keys.Take(0x41, false, Hotkey.Win | Hotkey.Shift, out run));     // a release without its press
        Assert.Null(run);

        Assert.True(keys.Take(0x41, true, Hotkey.Win | Hotkey.Shift, out run));
        run!();
        Assert.True(keys.Take(0x41, true, Hotkey.Win | Hotkey.Shift, out run));       // held: repeats go nowhere
        Assert.Null(run);
        Assert.True(keys.Take(0x41, false, Hotkey.Shift, out run));                   // its release too, Win let go first
        Assert.Null(run);
        Assert.Equal(1, runs);

        keys.Clear(2);
        Assert.False(keys.Take(0x41, true, Hotkey.Win | Hotkey.Shift, out run));
        Assert.False(keys.Any);
        Assert.False(Hotkey.CanHook(Hotkey.Win, 0x4C));                               // Win + L locks the PC first
        Assert.True(Hotkey.CanHook(Hotkey.Win | Hotkey.Shift, 0x41));
    }

    [Theory]
    [InlineData("https://verti.local/index.html", true)]
    [InlineData("https://VERTI.local/", true)]
    [InlineData("https://www.youtube.com/embed/x", false)]
    [InlineData("https://cards.verti.local/kit/box.html?card=x", false)] // a built card's frame is not the page
    [InlineData("about:srcdoc", false)]
    [InlineData("https://verti.local.evil.example/", false)]
    [InlineData("http://verti.local/index.html", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void OnlyVertisOwnPageGivesOrders(string? source, bool own) => Assert.Equal(own, MainWindow.IsOwnPage(source));
}

public sealed class EventTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement;

    [Fact]
    public void AcceptsAValidEvent()
    {
        Assert.True(EventStore.TryParse(Json("""{"title":" Dentist ","date":"2026-12-05","start":"09:00","end":"10:00"}"""), out var e));
        Assert.Equal("Dentist", e.Title);
        Assert.False(string.IsNullOrEmpty(e.Id)); // no id = a new event
    }

    [Theory]
    [InlineData("""{"title":"","date":"2026-12-05"}""")]                               // no title
    [InlineData("""{"title":"x","date":"2026-13-01"}""")]                              // no such date
    [InlineData("""{"title":"x","date":"2026-12-05","start":"25:00"}""")]              // no such time
    [InlineData("""{"title":"x","date":"2026-12-05","end":"10:00"}""")]                // an end without a start
    [InlineData("""{"title":"x","date":"2026-12-05","start":"10:00","end":"09:00"}""")] // ends before it starts
    [InlineData("""{"title":5,"date":"2026-12-05"}""")]                                // not a string
    public void RejectsInvalidEvents(string json) => Assert.False(EventStore.TryParse(Json(json), out _));

    [Fact]
    public void AGoogleChangeUpdatesTheLocalCopy()
    {
        using var store = new EventStore(_db);
        store.ApplyRemote("me@example.com", "g1", "Lunch", "2026-12-05", "12:00", null, "");
        store.ApplyRemote("me@example.com", "g1", "Lunch", "2026-12-05", "12:00", null, ""); // unchanged: no write, same row
        store.ApplyRemote("me@example.com", "g1", "Late lunch", "2026-12-05", "13:00", "14:00", "");
        var e = Assert.Single(store.Range("2026-12-01", "2026-12-31"));
        Assert.Equal(("Late lunch", "13:00", "14:00"), (e.Title, e.Start, e.End));
    }

    [Fact]
    public void ALocalEditNotYetPushedWins()
    {
        using var store = new EventStore(_db);
        store.ApplyRemote("me@example.com", "g1", "Lunch", "2026-12-05", null, null, "");
        var local = store.Range("2026-12-05", "2026-12-05")[0];
        store.Save(local with { Title = "Brunch" });
        store.ApplyRemote("me@example.com", "g1", "Lunch at noon", "2026-12-05", null, null, "");
        Assert.Equal("Brunch", store.Range("2026-12-05", "2026-12-05")[0].Title);
    }

    [Fact]
    public void OnlyAChangeGoogleWouldSeeQueuesTheEvent()
    {
        using var store = new EventStore(_db);
        store.ApplyRemote("me@example.com", "g1", "Holiday", "2026-12-24", null, null, "");
        var local = store.Range("2026-12-24", "2026-12-24")[0];
        store.Save(local with { Early = [1, 7] }); // the early reminders are local
        store.Save(local with { Early = [1, 7] }); // saved again as it is
        Assert.Empty(store.Pending("me@example.com"));
        Assert.Equal([1, 7], store.Range("2026-12-24", "2026-12-24")[0].Early);
        store.Save(local with { Note = "Pack" });
        Assert.Single(store.Pending("me@example.com"));
    }

    [Fact]
    public void AnEventDeletedWhileItWasOnItsWayIsReported()
    {
        using var store = new EventStore(_db);
        store.Save(new CalendarEvent("e1", "Typo", "2026-12-05", null, null, ""));
        var p = Assert.Single(store.Pending("me@example.com"));
        store.Delete("e1"); // Google never had it: gone at once
        Assert.False(store.MarkPushed("e1", "g1", "me@example.com", p.Dirty)); // so GoogleSync deletes it at Google
        store.Save(new CalendarEvent("e2", "Kept", "2026-12-05", null, null, ""));
        Assert.True(store.MarkPushed("e2", "g2", "me@example.com", 1));

        using var todos = new TodoStore(_db);
        todos.Save(new TodoItem("t1", "Typo", false));
        todos.Delete("t1");
        Assert.False(todos.MarkPushed("t1", "g1", "me@example.com", 1));
    }

    private static Google.Apis.Calendar.v3.Data.EventDateTime Day(string date) => new() { Date = date };
    private static Google.Apis.Calendar.v3.Data.EventDateTime Time(string local) =>
        new() { DateTimeDateTimeOffset = new DateTimeOffset(DateTime.Parse(local, System.Globalization.CultureInfo.InvariantCulture)) };

    private static CalendarEvent Local(Google.Apis.Calendar.v3.Data.Event g)
    {
        var x = GoogleSync.ToLocal(g)!.Value;
        return new CalendarEvent("e1", x.Title, x.Date, x.Start, x.End, x.Note);
    }

    [Fact]
    public void AHolidayOfSeveralDaysKeepsItsDaysAtGoogle()
    {
        var g = new Google.Apis.Calendar.v3.Data.Event { Summary = "Holiday", Start = Day("2026-12-24"), End = Day("2027-01-03") };
        GoogleSync.Fill(g, Local(g) with { Title = "Winter holiday" });
        Assert.Equal(("Winter holiday", "2026-12-24", "2027-01-03"), (g.Summary, g.Start.Date, g.End.Date));

        GoogleSync.Fill(g, Local(g) with { Date = "2026-12-25" }); // moved a day: still ten days
        Assert.Equal(("2026-12-25", "2027-01-04"), (g.Start.Date, g.End.Date));
    }

    [Fact]
    public void AnEventPastMidnightKeepsItsEndAtGoogle()
    {
        var g = new Google.Apis.Calendar.v3.Data.Event { Summary = "Party", Start = Time("2026-12-05T22:00"), End = Time("2026-12-06T02:00") };
        var (start, end) = (g.Start, g.End);
        var local = Local(g);
        Assert.Equal(("22:00", null), (local.Start, local.End));

        GoogleSync.Fill(g, local with { Note = "Bring cake" });
        Assert.Equal("Bring cake", g.Description);
        Assert.Same(start, g.Start); // untouched: its own time zone stays too
        Assert.Same(end, g.End);

        GoogleSync.Fill(g, local with { Start = "21:00" }); // an hour earlier: still four hours
        Assert.Equal(TimeSpan.FromHours(4), g.End.DateTimeDateTimeOffset - g.Start.DateTimeDateTimeOffset);

        GoogleSync.Fill(g, local with { Start = "21:00", End = "23:00" }); // an end typed here is the end
        Assert.Equal(TimeSpan.FromHours(2), g.End.DateTimeDateTimeOffset - g.Start.DateTimeDateTimeOffset);
    }

    [Fact]
    public void ALongDescriptionIsNotCutAtGoogle()
    {
        var text = new string('x', 5000);
        var g = new Google.Apis.Calendar.v3.Data.Event { Summary = "  " + new string('t', 300), Description = text, Start = Time("2026-12-05T10:00"), End = Time("2026-12-05T11:00") };
        var title = g.Summary;
        var local = Local(g);
        Assert.Equal((200, 2000), (local.Title.Length, local.Note.Length));

        GoogleSync.Fill(g, local with { Start = "12:00", End = "13:00" });
        Assert.Equal(text, g.Description);
        Assert.Equal(title, g.Summary);
        Assert.Equal(12, g.Start.DateTimeDateTimeOffset!.Value.ToLocalTime().Hour);

        GoogleSync.Fill(g, local with { Note = "Short now" }); // a note changed here does replace it
        Assert.Equal("Short now", g.Description);
    }

    [Fact]
    public void ANewEventGetsADayOrAnHour()
    {
        var day = GoogleSync.Fill(new(), new CalendarEvent("e1", "Day off", "2026-12-05", null, null, "n"));
        Assert.Equal(("Day off", "n", "2026-12-05", "2026-12-06"), (day.Summary, day.Description, day.Start.Date, day.End.Date));
        var timed = GoogleSync.Fill(new(), new CalendarEvent("e1", "Call", "2026-12-05", "09:00", null, ""));
        Assert.Equal(TimeSpan.FromHours(1), timed.End.DateTimeDateTimeOffset - timed.Start.DateTimeDateTimeOffset);

        // All day turned into a time, and back: the other kind of start is gone.
        GoogleSync.Fill(day, new CalendarEvent("e1", "Day off", "2026-12-05", "09:00", "10:00", "n"));
        Assert.Null(day.Start.Date);
        GoogleSync.Fill(day, new CalendarEvent("e1", "Day off", "2026-12-07", null, null, "n"));
        Assert.Equal(("2026-12-07", "2026-12-08", null), (day.Start.Date, day.End.Date, day.Start.DateTimeDateTimeOffset));
    }

    [Theory]
    [InlineData(403, "forbiddenForNonOrganizer", true)]
    [InlineData(400, "invalid", true)]
    [InlineData(403, "rateLimitExceeded", false)]   // too many requests: every item would get it, the run ends
    [InlineData(403, "quotaExceeded", false)]
    [InlineData(429, "rateLimitExceeded", false)]
    [InlineData(401, "authError", false)]           // the sign-in ran out
    [InlineData(500, "backendError", false)]
    public void OnlyARefusalOfTheItemItselfIsSkipped(int status, string reason, bool refused)
    {
        var ex = new Google.GoogleApiException("calendar", "no")
        {
            HttpStatusCode = (System.Net.HttpStatusCode)status,
            Error = new() { Errors = [new() { Reason = reason }] },
        };
        Assert.Equal(refused, GoogleSync.IsRefused(ex));
    }
}

public sealed class BirthDateTests
{
    [Theory]
    [InlineData("", true)]
    [InlineData("1990-03-20", true)]
    [InlineData("2000-02-29", true)]
    [InlineData("2001-02-29", false)] // no such day
    [InlineData("1899-12-31", false)]
    [InlineData("1990-3-20", false)]
    [InlineData("<script>", false)]
    public void BirthDateMustBeARealPastDate(string text, bool valid) => Assert.Equal(valid, SettingsStore.IsBirthDate(text));

    [Fact]
    public void BirthDateCannotBeInTheFuture() => Assert.False(SettingsStore.IsBirthDate(DateTime.Today.AddDays(1).ToString("yyyy-MM-dd")));
}

public sealed class PlaceTests
{
    [Theory]
    [InlineData("null", true, null)]
    [InlineData("""{ "name": " İstanbul ", "lat": 41.01, "lon": 28.95 }""", true, "İstanbul")]
    [InlineData("""{ "name": "", "lat": 41, "lon": 28 }""", false, null)]
    [InlineData("""{ "name": "Nowhere", "lat": 91, "lon": 28 }""", false, null)]
    [InlineData("""{ "name": "Nowhere", "lat": 41, "lon": -181 }""", false, null)]
    [InlineData("""{ "name": "Nowhere", "lat": "41", "lon": 28 }""", false, null)]
    [InlineData("\"İstanbul\"", false, null)]
    public void PlaceNeedsANameAndARealPosition(string json, bool valid, string? name)
    {
        Assert.Equal(valid, SettingsStore.TryParsePlace(JsonDocument.Parse(json).RootElement, out var place));
        Assert.Equal(name, place?.Name);
    }

    [Fact]
    public void SettingsFromBeforeTheSetupCountAsSetUp()
    {
        var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        Assert.True(JsonSerializer.Deserialize<AppSettings>("{\"theme\":\"ember\"}", web)!.SetupDone);
        Assert.False(JsonSerializer.Deserialize<AppSettings>("{\"setupDone\":false}", web)!.SetupDone);
    }
}

public sealed class SafeWriteTests
{
    [Fact]
    public void ReplacesTheFileAndLeavesNoTemporaryFile()
    {
        var path = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.json");
        try
        {
            File.WriteAllText(path, "old");
            SettingsStore.WriteSafely(path, "new ğüş");
            Assert.Equal("new ğüş", File.ReadAllText(path));
            Assert.False(File.Exists(path + ".tmp"));
        }
        finally { File.Delete(path); }
    }
}

public sealed class DietTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement;

    [Fact]
    public void EntriesTakeTheFoodsValuesWhenSavedAndStayOnTheirDay()
    {
        using var store = new DietStore(_db);
        var monday = new DateTime(2026, 12, 7, 8, 0, 0);
        store.SaveFood(new Food("bread", "Bread", "g", 250, 9, 49, 3.2, 30));
        store.SaveFood(new Food("soup", "Lentil soup", "portion", 180, 10, null, 4, null));
        Assert.True(store.SaveEntry("e1", "breakfast", "bread", 60, monday));
        Assert.True(store.SaveEntry("e2", "lunch", "soup", 1.5, monday));
        Assert.False(store.SaveEntry("e3", "lunch", "soup", 101, monday)); // more than 100 portions
        Assert.False(store.SaveEntry("e3", "lunch", "gone", 1, monday));

        var entries = store.Entries(monday);
        Assert.Equal(["e1", "e2"], entries.Select(e => e.Id));
        Assert.Equal((150, 5.4, 29.4, 1.9), (entries[0].Kcal, entries[0].Protein, entries[0].Carbs, entries[0].Fat));
        Assert.Equal((270, (double?)null), (entries[1].Kcal, entries[1].Carbs));

        // Editing the food leaves the day; editing the entry the next day keeps it on its day, with the food's new values.
        store.SaveFood(new Food("bread", "Bread", "g", 300, 9, 49, 3.2, 30));
        Assert.Equal(150, store.Entries(monday)[0].Kcal);
        Assert.True(store.SaveEntry("e1", "breakfast", "bread", 100, monday.AddDays(1)));
        Assert.Equal(300, store.Entries(monday)[0].Kcal);
        Assert.Empty(store.Entries(monday.AddDays(1)));

        store.DeleteFood("soup");
        Assert.Equal("Lentil soup", store.Entries(monday)[1].Name);
        Assert.Equal([570, 0, 0, 0, 0, 0, 0], store.Days(monday.Date, 7));
        Assert.Equal(["bread"], store.Foods().Select(f => f.Id));
        store.DeleteEntry("e2");
        Assert.Equal([300, 0], store.Days(monday.Date, 2));
    }

    [Theory]
    [InlineData("""{ "id": "off:8690504020509", "name": " Gofret ", "unit": "g", "kcal": 543, "protein": 6.5, "carbs": 58, "fat": 31, "portion": 36 }""", true)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "portion", "kcal": 180 }""", true)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "portion", "kcal": 180, "protein": null }""", true)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "cup", "kcal": 180 }""", false)]
    [InlineData("""{ "id": "f1", "name": "", "unit": "g", "kcal": 180 }""", false)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "g" }""", false)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "g", "kcal": -1 }""", false)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "g", "kcal": "180" }""", false)]
    [InlineData("""{ "id": "f1", "name": "Soup", "unit": "g", "kcal": 180, "fat": 2000 }""", false)]
    [InlineData("""{ "id": "a b", "name": "Soup", "unit": "g", "kcal": 180 }""", false)]
    public void FoodsAreChecked(string json, bool valid) => Assert.Equal(valid, DietStore.TryParseFood(Json(json), out _));

    [Fact]
    public void APortionSizeOnlyForFoodsByWeight()
    {
        Assert.True(DietStore.TryParseFood(Json("""{ "id": "f", "name": "Egg", "unit": "portion", "kcal": 70, "portion": 50 }"""), out var food));
        Assert.Null(food.Portion);
    }

    [Theory]
    [InlineData("""{ "id": "e1", "meal": "dinner", "food": "bread", "amount": 60 }""", true)]
    [InlineData("""{ "id": "e1", "meal": "supper", "food": "bread", "amount": 60 }""", false)]
    [InlineData("""{ "id": "e1", "meal": "dinner", "food": "bread", "amount": 0 }""", false)]
    [InlineData("""{ "id": "e1", "meal": "dinner", "food": "bread", "amount": 5001 }""", false)]
    [InlineData("""{ "id": "e1", "meal": "dinner", "food": "bread" }""", false)]
    public void EntriesAreChecked(string json, bool valid) => Assert.Equal(valid, DietStore.TryParseEntry(Json(json), out _));

    [Fact]
    public void TheGoalNeedsKcalAndClearsMissingMacros()
    {
        var s = new AppSettings { DietProtein = 120 };
        Assert.False(DietStore.TryApplyGoal(Json("""{ "kcal": 300 }"""), s));
        Assert.True(DietStore.TryApplyGoal(Json("""{ "kcal": 2200, "carbs": 250, "fat": 5000 }"""), s));
        Assert.Equal((2200, 0, 250, 0), (s.DietKcal, s.DietProtein, s.DietCarbs, s.DietFat));
    }

    [Fact]
    public void ReadsOpenFoodFactsSearchAndProducts()
    {
        var hits = FoodSearch.ParseSearch("""{ "hits": [ { "code": "8690120060217", "brands": ["xx:Torku"], "product_name": "Gofret" }, { "code": "1", "product_name": "Bad code" }, { "code": "8690526075518" } ] }""");
        Assert.Equal([new FoodHit("8690120060217", "Gofret", "Torku")], hits);

        var p = FoodSearch.ParseProduct("8690504020509", """{ "product": { "product_name": "Çikolatalı Gofret", "brands": "Ülker,Ülker Bisküvi", "serving_quantity": "36", "nutriments": { "energy-kcal_100g": 543, "proteins_100g": 6.5, "carbohydrates_100g": 58, "fat_100g": 31 } } }""");
        Assert.Equal(new FoodProduct("8690504020509", "Çikolatalı Gofret", "Ülker", 543, 6.5, 58, 31, 36), p);
        var fromKj = FoodSearch.ParseProduct("1234567890123", """{ "product": { "product_name": "Su", "nutriments": { "energy_100g": 418.4 } } }""");
        Assert.Equal((100.0, (double?)null, (double?)null), (fromKj!.Kcal, fromKj.Protein, fromKj.Portion));
        Assert.Null(FoodSearch.ParseProduct("1234567890123", """{ "product": { "product_name": "No values", "nutriments": {} } }"""));
        Assert.Null(FoodSearch.ParseProduct("1234567890123", """{ "status": 0 }"""));
    }
}

public sealed class HydrationTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    [Fact]
    public void UndoRemovesTheLatestDrinkNotTheNewestRow()
    {
        using var store = new HydrationStore(_db);
        var day = new DateTime(2026, 12, 10);
        store.Add(day.AddHours(12), 500); // drunk here at noon
        store.Add(day.AddHours(10), 250); // the laptop's 10:00 drink, brought by sync afterwards: a newer row
        store.UndoLast(day.AddHours(13));
        Assert.Equal([250], store.Days(day, 1));
        Assert.Equal(day.AddHours(10), store.LastDrink(day.AddHours(13)));
    }

    [Fact]
    public void TwoEqualDrinksInTheSameSecondStayTwoBetweenDevices()
    {
        using var store = new HydrationStore(_db);
        var at = new DateTime(2026, 12, 10, 9, 0, 0);
        store.Add(at.AddMilliseconds(100), 250);
        store.Add(at.AddMilliseconds(700), 250);
        using var db = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={_db}");
        db.Open();
        var records = DeviceSyncData.Collect(db, new AppSettings(), at.Date);
        Assert.Equal(2, records.Keys.Count(k => k.StartsWith("drinks/")));
        Assert.Equal([500], store.Days(at.Date, 1));
        Assert.Equal(at.AddMilliseconds(700), store.LastDrink(at.AddHours(1)));
    }

    [Fact]
    public void CountsByDayFromMidnightAndUndoesOnlyToday()
    {
        using var store = new HydrationStore(_db);
        var thursday = new DateTime(2026, 12, 10, 8, 0, 0);
        store.Add(thursday.AddHours(-9), 300); // Wednesday 23:00
        store.Add(thursday, 250);
        store.Add(thursday.AddHours(1), 500);
        Assert.Equal([0, 0, 300, 750, 0, 0, 0], store.Days(new DateTime(2026, 12, 7), 7));
        store.UndoLast(thursday);
        store.UndoLast(thursday);
        store.UndoLast(thursday); // nothing left today: Wednesday's drink stays
        Assert.Equal([300, 0], store.Days(new DateTime(2026, 12, 9), 2));
    }

    [Fact]
    public void WeekStartsOnMonday()
    {
        using var store = new HydrationStore(_db);
        var sunday = new DateTime(2026, 12, 13, 12, 0, 0);
        store.Add(sunday, 400);
        var json = JsonSerializer.Serialize(store.State(new AppSettings(), sunday));
        Assert.Contains("\"today\":400", json);
        Assert.Contains("\"weekStart\":\"2026-12-07\"", json);
        Assert.Contains("\"week\":[0,0,0,0,0,0,400]", json);
    }

    [Theory]
    [InlineData(10, 30, 0, null, null, true)]      // 10:00, nothing yet: due 30 min after 09:00
    [InlineData(9, 20, 0, null, null, false)]      // 09:20: not yet
    [InlineData(10, 30, 0, 10, null, false)]       // drank at 10:00
    [InlineData(10, 30, 0, null, 10, false)]       // reminded at 10:00
    [InlineData(10, 30, 2000, null, null, false)]  // target reached
    [InlineData(23, 30, 0, null, null, false)]     // night
    public void RemindsWhenDue(int hour, int remind, int today, int? drankAt, int? remindedAt, bool due)
    {
        var day = new DateTime(2026, 12, 10);
        var at = (int? h) => h is { } v ? day.AddHours(v) : (DateTime?)null;
        Assert.Equal(due, HydrationStore.ReminderDue(day.AddHours(hour), remind, today, 2000, at(drankAt), at(remindedAt)));
    }

    [Fact]
    public void AcceptsOnlyAValidGoal()
    {
        var s = new AppSettings();
        Assert.True(HydrationStore.TryApplyGoal(JsonDocument.Parse("""{"target":2500,"sizes":[200,750],"remind":45}""").RootElement, s));
        Assert.Equal((2500, 200, 750, 45), (s.HydrationTarget, s.HydrationSizes[0], s.HydrationSizes[1], s.HydrationRemind));
        Assert.False(HydrationStore.TryApplyGoal(JsonDocument.Parse("""{"target":5,"sizes":[0,1,2],"remind":7}""").RootElement, s));
        Assert.Equal(2500, s.HydrationTarget);
    }
}

public sealed class SubscriptionTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    [Theory]
    [InlineData("2026-01-31", "month", "2026-02-15", "2026-02-28")] // short month: its last day
    [InlineData("2026-01-31", "month", "2026-03-01", "2026-03-31")] // and the 31st again after it
    [InlineData("2026-03-20", "month", "2026-03-20", "2026-03-20")] // today counts
    [InlineData("2026-12-25", "month", "2026-12-06", "2026-12-25")] // not started yet
    [InlineData("2026-11-03", "week", "2026-12-06", "2026-12-08")]
    [InlineData("2026-11-03", "week", "2026-12-08", "2026-12-08")]
    [InlineData("2024-02-29", "year", "2026-12-06", "2027-02-28")]
    [InlineData("2020-03-01", "year", "2026-02-10", "2026-03-01")]
    public void NextRenewal(string start, string period, string today, string next)
    {
        DateTime D(string s) => DateTime.ParseExact(s, "yyyy-MM-dd", null);
        Assert.Equal(D(next), SubscriptionStore.Next(D(start), period, D(today)));
    }

    [Fact]
    public void RemindsOnceTheDayBeforeFromNine()
    {
        using var store = new SubscriptionStore(_db);
        store.Save(new("a", "Netflix", 229.99m, "TRY", "month", new DateTime(2026, 11, 11)));
        store.Save(new("b", "iCloud", 0.99m, "USD", "month", new DateTime(2026, 11, 20)));
        var evening = new DateTime(2026, 12, 10, 8, 0, 0);
        Assert.Empty(store.TakeDueReminders(evening));                 // before 09:00
        var due = store.TakeDueReminders(evening.AddHours(2));
        Assert.Equal(("a", new DateTime(2026, 12, 11)), (due.Single().Sub.Id, due.Single().Next));
        Assert.Equal(229.99m, due.Single().Sub.Price);
        Assert.Empty(store.TakeDueReminders(evening.AddHours(5)));     // once per renewal
        Assert.Single(store.TakeDueReminders(new DateTime(2027, 1, 10, 9, 0, 0))); // the next one
    }

    [Fact]
    public void AcceptsOnlyAValidSubscription()
    {
        bool Ok(string json) => SubscriptionStore.TryParse(JsonDocument.Parse(json).RootElement, out _);
        Assert.True(Ok("""{"id":"x","name":" Netflix ","price":229.99,"currency":"TRY","period":"month","start":"2026-11-11"}"""));
        Assert.False(Ok("""{"id":"x","name":"N","price":0,"currency":"TRY","period":"month","start":"2026-11-11"}"""));
        Assert.False(Ok("""{"id":"x","name":"N","price":1.234,"currency":"TRY","period":"month","start":"2026-11-11"}"""));
        Assert.False(Ok("""{"id":"x","name":"N","price":5,"currency":"try","period":"month","start":"2026-11-11"}"""));
        Assert.False(Ok("""{"id":"x","name":"N","price":5,"currency":"TRY","period":"day","start":"2026-11-11"}"""));
        Assert.False(Ok("""{"id":"x","name":"N","price":5,"currency":"TRY","period":"month","start":"11/11/2026"}"""));
        Assert.False(Ok("""{"id":"x","name":"  ","price":5,"currency":"TRY","period":"month","start":"2026-11-11"}"""));
    }
}

public sealed class CustomCardTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    [Fact]
    public void AcceptsOnlyAValidRecipe()
    {
        CustomCard? Parse(string json) => CustomCardStore.TryParse(JsonDocument.Parse(json).RootElement, out var c) ? c : null;
        Assert.Equal(new CustomCard("a-1", "Reading", "progress", 20, "pages", 5, ""),
            Parse("""{"id":"a-1","name":" Reading ","view":"progress","goal":20,"unit":"pages","step":5,"date":"2027-01-01"}"""));
        Assert.Equal(new CustomCard("a", "Trip", "countdown", 0, "", 0, "2027-01-14"), Parse("""{"id":"a","name":"Trip","view":"countdown","date":"2027-01-14","goal":9}"""));
        Assert.NotNull(Parse("""{"id":"a","name":"Workout","view":"streak"}"""));
        Assert.NotNull(Parse("""{"id":"a","name":"Running","view":"chart","unit":"km"}"""));
        Assert.Null(Parse("""{"id":"a","name":"X","view":"html","code":"<script>"}"""));          // only Verti's views
        Assert.Null(Parse("""{"id":"A b","name":"X","view":"streak"}"""));
        Assert.Null(Parse("""{"id":"a","name":"  ","view":"streak"}"""));
        Assert.Null(Parse($$"""{"id":"a","name":"{{new string('x', 41)}}","view":"streak"}"""));
        Assert.Null(Parse("""{"id":"a","name":"X","view":"progress","goal":0,"step":1}"""));
        Assert.Null(Parse("""{"id":"a","name":"X","view":"progress","goal":10}"""));              // no step
        Assert.Null(Parse("""{"id":"a","name":"X","view":"progress","goal":"10","step":1}"""));
        Assert.Null(Parse("""{"id":"a","name":"X","view":"chart","unit":"a unit too long"}"""));
        Assert.Null(Parse("""{"id":"a","name":"X","view":"countdown","date":"14/01/2027"}"""));
        Assert.Null(Parse("""[]"""));
    }

    [Fact]
    public void KeepsANumberADayAndDropsThemWithTheCard()
    {
        using var store = new CustomCardStore(_db);
        var now = new DateTime(2026, 12, 15, 10, 0, 0);
        Assert.True(store.Save(new("a", "Reading", "progress", 20, "pages", 5, "")));
        Assert.True(store.Log("a", now.Date, 5));
        Assert.True(store.Log("a", now.Date, 12.5));              // the day's number is replaced
        Assert.True(store.Log("a", now.Date.AddDays(-1), 20));
        Assert.False(store.Log("gone", now.Date, 1));             // no such card
        string State() => JsonSerializer.Serialize(store.State(now));
        Assert.Contains("\"days\":{\"2026-12-15\":12.5,\"2026-12-14\":20}", State());
        Assert.True(store.Log("a", now.Date, 0));                 // 0 takes the day away
        Assert.Contains("\"days\":{\"2026-12-14\":20}", State());
        Assert.True(store.Save(new("a", "Books", "progress", 30, "pages", 10, "")));
        Assert.Equal(("Books", 30), (store.All().Single().Name, store.All().Single().Goal));
        store.Delete("a");
        Assert.True(store.Save(new("a", "Again", "streak", 0, "", 0, "")));
        Assert.Contains("\"days\":{}", State());                 // the old card's days did not come back
    }

    [Fact]
    public void AcceptsOnlyAValidDayAndNumber()
    {
        var today = new DateTime(2026, 12, 15, 23, 0, 0);
        bool Ok(string json) => CustomCardStore.TryParseLog(JsonDocument.Parse(json).RootElement, today, out _, out _, out _);
        Assert.True(Ok("""{"id":"a","date":"2026-12-15","value":3.5}"""));
        Assert.True(Ok("""{"id":"a","date":"2026-12-01","value":0}"""));
        Assert.False(Ok("""{"id":"a","date":"2026-12-16","value":1}"""));   // tomorrow
        Assert.False(Ok("""{"id":"a","date":"2025-01-01","value":1}"""));   // too long ago
        Assert.False(Ok("""{"id":"a","date":"2026-12-15","value":-1}"""));
        Assert.False(Ok("""{"id":"a","date":"2026-12-15","value":"1"}"""));
        Assert.False(Ok("""{"id":"a","date":"2026-12-15"}"""));
        Assert.False(Ok("""{"id":"","date":"2026-12-15","value":1}"""));
    }

    [Fact]
    public void ARowThatIsNotARecipeIsLeftOut()
    {
        using var store = new CustomCardStore(_db);
        store.Save(new("a", "Workout", "streak", 0, "", 0, ""));
        using (var db = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={_db}")) // as sync from another device writes
        {
            db.Open();
            using var cmd = db.CreateCommand();
            cmd.CommandText = "INSERT INTO custom_cards (id, name, view, goal) VALUES ('b', 'Bad', 'script', 'x'); INSERT INTO custom_values VALUES ('a', 'someday', 'x')";
            cmd.ExecuteNonQuery();
        }
        Assert.Equal("a", store.All().Single().Id);
        Assert.Contains("\"days\":{}", JsonSerializer.Serialize(store.State(new DateTime(2026, 12, 15))));
    }

    [Fact]
    public void StopsAtFiftyCards()
    {
        using var store = new CustomCardStore(_db);
        for (var i = 0; i < CustomCardStore.MaxCards; i++) Assert.True(store.Save(new($"c{i}", "Card", "streak", 0, "", 0, "")));
        Assert.False(store.Save(new("one-more", "Card", "streak", 0, "", 0, "")));
        Assert.True(store.Save(new("c0", "Renamed", "streak", 0, "", 0, "")));
    }

    private static bool Parses(string json, out CustomCard card) => CustomCardStore.TryParse(JsonDocument.Parse(json).RootElement, out card);

    [Fact]
    public void ACommandCardIsOneLineOfCommandAndItsLimits()
    {
        const string ok = """{"id":"log","name":"Log","view":"terminal","command":"  ping -t 10.0.0.2 ","every":0,"fit":"log","cols":2,"blocks":3}""";
        Assert.True(Parses(ok, out var card));
        Assert.Equal(("ping -t 10.0.0.2", 0, "log", 2, 3), (card.Command, card.Every, card.Fit, card.Cols, card.Blocks));
        Assert.False(Parses(ok.Replace("  ping -t 10.0.0.2 ", ""), out _)); // no command
        Assert.False(Parses(ok.Replace("ping -t", "ping\\ndel"), out _)); // a second line the owner might not see
        Assert.False(Parses(ok.Replace("\"every\":0", "\"every\":1"), out _)); // faster than every 2 seconds
        Assert.False(Parses(ok.Replace("\"fit\":\"log\"", "\"fit\":\"html\""), out _));
        Assert.False(Parses(ok.Replace("\"cols\":2", "\"cols\":5"), out _));
        Assert.False(Parses(ok.Replace("ping -t 10.0.0.2", new string('x', CustomCardStore.MaxCommand + 1)), out _));
        // Another view takes no command along.
        Assert.True(Parses("""{"id":"s","name":"S","view":"streak","command":"calc"}""", out var streak));
        Assert.Equal("", streak.Command);
    }

    [Fact]
    public void AnAnimationCardNamesOneOfVertisAnimationsAndTakesNoCommand()
    {
        const string ok = """{"id":"a","name":"Rain","view":"animation","fit":"rain","cols":4,"blocks":4,"command":"calc"}""";
        Assert.True(Parses(ok, out var card));
        Assert.Equal(("rain", 4, 4, ""), (card.Fit, card.Cols, card.Blocks, card.Command));
        Assert.False(Parses(ok.Replace("\"fit\":\"rain\"", "\"fit\":\"<b>\""), out _)); // not one of the names
        Assert.False(Parses(ok.Replace("\"blocks\":4", "\"blocks\":5"), out _));
        using var store = new CustomCardStore(_db);
        store.Save(card);
        Assert.Empty(store.Allowed()); // nothing to allow, nothing to run
        Assert.False(store.Allow("a", ""));
    }

    [Fact]
    public void ABuiltCardIsCodeTheHostKeepsAndThePageNeverGets()
    {
        const string ok = """{"id":"timer","name":"Timer","view":"app","cols":2,"blocks":2,"code":"export default () => {}","style":".a{}","command":"calc"}""";
        Assert.True(Parses(ok, out var card));
        Assert.Equal(("export default () => {}", ".a{}", 2, 2, ""), (card.Code, card.Style, card.Cols, card.Blocks, card.Command));
        Assert.False(Parses(ok.Replace("export default () => {}", ""), out _)); // a new one needs its code
        Assert.False(Parses(ok.Replace("export default () => {}", new string('x', CustomCardStore.MaxCode + 1)), out _));
        Assert.False(Parses(ok.Replace(".a{}", new string('x', CustomCardStore.MaxStyle + 1)), out _));
        Assert.False(Parses(ok.Replace("\"blocks\":2", "\"blocks\":5"), out _));
        // Another view takes no code along.
        Assert.True(Parses("""{"id":"s","name":"S","view":"streak","code":"alert(1)"}""", out var streak));
        Assert.Equal("", streak.Code);

        using var store = new CustomCardStore(_db);
        store.Save(card);
        // Renamed and resized by the form, which has no code to send: the code stays. Not for a card of another kind.
        var renamed = JsonDocument.Parse("""{"id":"timer","name":"Pomodoro","view":"app","cols":3,"blocks":1}""").RootElement;
        Assert.False(CustomCardStore.TryParse(renamed, out _));
        Assert.False(CustomCardStore.TryParse(renamed, out _, streak));
        Assert.True(CustomCardStore.TryParse(renamed, out var kept, card));
        Assert.Equal(("Pomodoro", 3, 1, card.Code, card.Style), (kept.Name, kept.Cols, kept.Blocks, kept.Code, kept.Style));
        store.Save(kept);
        Assert.Equal(CustomCardStore.Version(card), CustomCardStore.Version(kept));
        Assert.NotEqual(CustomCardStore.Version(card), CustomCardStore.Version(card with { Code = "export default () => 1" }));

        // The page is told the card's version and what it kept, never its code.
        var state = JsonSerializer.Serialize(store.State(DateTime.Now));
        Assert.Contains(CustomCardStore.Version(card), state);
        Assert.DoesNotContain("export default", state);
        Assert.Empty(store.Allowed()); // nothing of it runs on the PC
    }

    [Fact]
    public void ABuiltCardKeepsItsOwnDataAsJsonWithinALimit()
    {
        using var store = new CustomCardStore(_db);
        store.Save(new CustomCard("timer", "Timer", "app", 0, "", 0, "", Cols: 1, Blocks: 1, Code: "export default () => {}"));
        store.Save(new CustomCard("read", "Reading", "streak", 0, "", 0, ""));
        Assert.True(store.SaveData("timer", """{"count":3,"note":"<b>"}"""));
        Assert.Contains("\"count\":3", JsonSerializer.Serialize(store.State(DateTime.Now)));
        Assert.False(store.SaveData("timer", "{not json"));
        Assert.False(store.SaveData("timer", "\"" + new string('x', CustomCardStore.MaxData) + "\""));
        Assert.False(store.SaveData("read", "{}")); // not a built card
        Assert.False(store.SaveData("nobody", "{}"));
        Assert.Contains("\"count\":3", JsonSerializer.Serialize(store.State(DateTime.Now))); // the refused ones changed nothing
        store.Delete("timer");
        store.Save(new CustomCard("timer", "Timer", "app", 0, "", 0, "", Cols: 1, Blocks: 1, Code: "export default () => {}"));
        Assert.DoesNotContain("count", JsonSerializer.Serialize(store.State(DateTime.Now))); // its data went with it
    }

    [Fact]
    public void ADraftOfABuiltCardIsCheckedLikeASavedOne()
    {
        JsonElement Json(string text) => JsonDocument.Parse(text).RootElement;
        var draft = CustomCardStore.ParseDraft(Json("""{"code":"export default () => {}","style":".a{}","id":"timer","view":"streak"}"""));
        Assert.Equal((CustomCardStore.DraftId, "app", "export default () => {}", ".a{}"), (draft!.Id, draft.View, draft.Code, draft.Style));
        Assert.Null(CustomCardStore.ParseDraft(Json("""{"style":".a{}"}"""))); // no code
        Assert.Null(CustomCardStore.ParseDraft(Json("""{"code":5}""")));
        Assert.Null(CustomCardStore.ParseDraft(Json("\"text\"")));
        Assert.Null(CustomCardStore.ParseDraft(Json("{\"code\":\"" + new string('x', CustomCardStore.MaxCode + 1) + "\"}")));
        // Served to the preview's box under the draft's id.
        var file = CardBox.Answer("https://cards.verti.local/card/preview/card.js", Wwwroot(), id => id == CustomCardStore.DraftId ? draft : null);
        Assert.Equal("export default () => {}", System.Text.Encoding.UTF8.GetString(file!.Value.Body));
    }

    /// <summary>The page's folder in the repository (the tests run from tests/Verti.Tests/bin/…).</summary>
    private static string Wwwroot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "src", "Verti.App", "wwwroot"))) dir = dir.Parent;
        return Path.Combine(dir!.FullName, "src", "Verti.App", "wwwroot");
    }

    [Fact]
    public void TheHostServesABuiltCardItsBoxItsKitAndItsOwnFilesAndNothingElse()
    {
        var card = new CustomCard("timer", "Timer", "app", 0, "", 0, "", Cols: 1, Blocks: 1, Code: "export default () => {}", Style: ".a{}");
        var streak = new CustomCard("read", "Reading", "streak", 0, "", 0, "");
        (byte[] Body, string Type)? Get(string path) => CardBox.Answer(path, Wwwroot(), id => id == "timer" ? card : id == "read" ? streak : null);
        string? Text(string path) => Get(path) is { } file ? System.Text.Encoding.UTF8.GetString(file.Body) : null;

        Assert.Equal("export default () => {}", Text("https://cards.verti.local/card/timer/card.js?v=1"));
        Assert.Equal(".a{}", Text("https://cards.verti.local/card/timer/card.css"));
        Assert.StartsWith("text/javascript", Get("https://cards.verti.local/card/timer/card.js")!.Value.Type);
        Assert.Contains("id=\"card\"", Text("https://cards.verti.local/kit/box.html?card=timer&at=1"));
        Assert.NotNull(Get("https://cards.verti.local/kit/kit.js"));
        Assert.NotNull(Get("https://cards.verti.local/kit/kit.css"));
        Assert.NotNull(Get("https://cards.verti.local/fonts/fonts.css"));
        Assert.Equal("font/woff2", Get("https://cards.verti.local/fonts/inter-latin.woff2")!.Value.Type);

        foreach (var no in new[]
                 {
                     "https://cards.verti.local/card/read/card.js", // not a built card
                     "https://cards.verti.local/card/nobody/card.js",
                     "https://cards.verti.local/card/timer/other.js",
                     "https://cards.verti.local/card/timer/../../index.html",
                     "https://cards.verti.local/index.html", "https://cards.verti.local/js/app.js", "https://cards.verti.local/i18n/tr.json", // Verti's own page
                     "https://cards.verti.local/kit/../index.html", "https://cards.verti.local/kit/%2e%2e/index.html", "https://cards.verti.local/fonts/..%2Findex.html",
                     "https://cards.verti.local/fonts/OFL.txt", "https://cards.verti.local/", "https://verti.local/kit/kit.js", "https://cards.verti.local.evil.example/kit/kit.js",
                 })
            Assert.Null(Get(no));

        // The box's policy is the same in the file and in the header, and lets nothing in or out but the card's own files.
        Assert.Contains($"content=\"{CardBox.Policy}\"", Text("https://cards.verti.local/kit/box.html"));
        Assert.Contains("default-src 'none'", CardBox.Policy);
        Assert.DoesNotContain("connect-src", CardBox.Policy);
        Assert.DoesNotContain("unsafe", CardBox.Policy);
        Assert.Contains("Content-Security-Policy: " + CardBox.Policy, CardBox.Headers("text/html; charset=utf-8"));
        Assert.DoesNotContain("Content-Security-Policy", CardBox.Headers("text/css"));
        Assert.Contains("X-Content-Type-Options: nosniff", CardBox.Headers("text/css"));
    }

    [Fact]
    public void ACommandRunsOnlyAsTheOwnerAllowedIt()
    {
        using var store = new CustomCardStore(_db);
        var card = new CustomCard("log", "Log", "terminal", 0, "", 0, "", "echo one", 5, "log", 1, 1);
        store.Save(card);
        Assert.Empty(store.Allowed()); // saved is not allowed
        Assert.False(store.Allow("log", "echo two")); // the question was about another command
        Assert.Empty(store.Allowed());
        Assert.True(store.Allow("log", "echo one"));
        Assert.Equal("echo one", Assert.Single(store.Allowed()).Command);
        Assert.Contains("\"allowed\":true", JsonSerializer.Serialize(store.State(DateTime.Now)));

        store.Save(card with { Name = "Renamed", Every = 10 }); // the same command: still allowed
        Assert.Single(store.Allowed());
        store.Save(card with { Command = "echo one & del x" }); // changed: asks again
        Assert.Empty(store.Allowed());
        Assert.Contains("\"allowed\":false", JsonSerializer.Serialize(store.State(DateTime.Now)));
        store.Save(new("s", "S", "streak", 0, "", 0, ""));
        Assert.False(store.Allow("s", "")); // only a command card
    }
}

public sealed class CommandRunnerTests
{
    [Fact]
    public void TheBufferKeepsTextAndDropsControlCodes()
    {
        var b = new TermBuffer();
        b.Feed("one\r\ntwo \u001b[31mred\u001b[0m\n10%\r20%");
        Assert.Equal("one\ntwo red\n20%", b.Text);
        b.Feed("\u001b[2J\u001b[Hframe"); // a program that draws clears first
        Assert.Equal("frame", b.Text);
        b.Feed("\u001b["); // a code cut in two by the read
        b.Feed("Hnext\u0007");
        Assert.Equal("next", b.Text);
    }

    [Fact]
    public void TheBufferKeepsTheLastLinesAndCutsLongOnes()
    {
        var b = new TermBuffer();
        for (var i = 0; i < TermBuffer.MaxLines + 50; i++) b.Feed($"line {i}\n");
        b.Feed(new string('x', TermBuffer.MaxLine + 100));
        var lines = b.Text.Split('\n');
        Assert.Equal(TermBuffer.MaxLines + 1, lines.Length);
        Assert.Equal("line 50", lines[0]);
        Assert.Equal(TermBuffer.MaxLine, lines[^1].Length);
    }

    private static JsonElement Json(object report) => JsonDocument.Parse(JsonSerializer.Serialize(report)).RootElement;

    private static async Task<JsonElement> Until(List<JsonElement> reports, Func<JsonElement, bool> seen)
    {
        for (var i = 0; i < 200; i++)
        {
            lock (reports) if (reports.LastOrDefault(seen) is { ValueKind: JsonValueKind.Object } found) return found;
            await Task.Delay(50);
        }
        throw new TimeoutException("the command reported nothing like it");
    }

    [Fact]
    public async Task ACommandReportsWhatItWritesAndItsEnd()
    {
        var reports = new List<JsonElement>();
        using var runner = new CommandRunner((_, r) => { lock (reports) reports.Add(Json(r)); });
        runner.Set([("a", "echo hello", 0)]);
        var end = await Until(reports, r => !r.GetProperty("running").GetBoolean() && r.GetProperty("exit").ValueKind == JsonValueKind.Number);
        Assert.Equal(("a", "hello", 0), (end.GetProperty("id").GetString(), end.GetProperty("text").GetString()!.Trim(), end.GetProperty("exit").GetInt32()));

        lock (reports) reports.Clear();
        runner.Restart("a"); // "Run again"
        await Until(reports, r => r.GetProperty("exit").ValueKind == JsonValueKind.Number);
    }

    [Fact]
    public async Task ACommandOffTheListStops()
    {
        var reports = new List<JsonElement>();
        using var runner = new CommandRunner((_, r) => { lock (reports) reports.Add(Json(r)); });
        // Writes a line, then waits far longer than the test (ping: both shells have it).
        runner.Set([("a", OperatingSystem.IsWindows() ? "echo up & ping -n 600 127.0.0.1 >nul" : "echo up; sleep 600", 0)]);
        await Until(reports, r => r.GetProperty("running").GetBoolean() && r.GetProperty("text").GetString()!.Contains("up"));
        runner.Set([]);
        await Task.Delay(600);
        int count;
        lock (reports) count = reports.Count;
        await Task.Delay(600);
        lock (reports) Assert.Equal(count, reports.Count); // nothing more from it
    }
}

public sealed class TodoReminderTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    [Fact]
    public void NotifiesOnceWhenDueAndAgainAfterASnooze()
    {
        using var store = new TodoStore(_db);
        store.Save(new("a", "Pills", false, "2026-12-07T09:00", "day"));
        store.Save(new("b", "Bins", false, "2026-12-07T18:00"));
        store.Save(new("c", "Done one", true, "2026-12-07T08:00"));
        store.Save(new("d", "No reminder", false));
        Assert.Equal(["a"], store.TakeDueReminders(new DateTime(2026, 12, 7, 9, 0, 0)).Select(t => t.Id));
        Assert.Empty(store.TakeDueReminders(new DateTime(2026, 12, 7, 9, 5, 0)));
        store.Save(new("a", "Pills", false, "2026-12-07T09:00", "day", "2026-12-07T09:15"));
        Assert.Empty(store.TakeDueReminders(new DateTime(2026, 12, 7, 9, 10, 0)));
        Assert.Equal(["a"], store.TakeDueReminders(new DateTime(2026, 12, 7, 9, 15, 0)).Select(t => t.Id));
        Assert.Equal(("2026-12-07T09:00", "day", "2026-12-07T09:15"), store.All().Where(t => t.Id == "a").Select(t => (t.Remind, t.Repeat, t.Snooze)).Single());
    }

    [Fact]
    public void AcceptsOnlyValidReminders()
    {
        bool Ok(string json) => TodoStore.TryParse(JsonDocument.Parse(json).RootElement, out _);
        Assert.True(Ok("""{"id":"a","text":"x","done":false}"""));
        Assert.True(Ok("""{"id":"a","text":"x","done":false,"remind":"2026-12-07T09:00","repeat":"month","snooze":null}"""));
        Assert.False(Ok("""{"id":"a","text":"x","done":false,"remind":"2026-12-07 09:00"}"""));
        Assert.False(Ok("""{"id":"a","text":"x","done":false,"remind":"2026-12-07T09:00","repeat":"year"}"""));
    }
}

public sealed class EventReminderTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_db);
    }

    private static string Due(List<(CalendarEvent Event, int DaysBefore)> due) => string.Join(" ", due.Select(d => $"{d.Event.Id}{d.DaysBefore}"));

    [Fact]
    public void RemindsBeforeTheStartAndOnTheEarlyDaysOnce()
    {
        using var store = new EventStore(_db);
        store.Save(new("a", "Dentist", "2026-12-14", "10:00", null, "", [1, 7]));
        store.Save(new("b", "Birthday", "2026-12-08", null, null, ""));
        store.Save(new("c", "Late", "2026-12-08", "00:05", null, ""));
        var at = (int day, int h, int m) => new DateTime(2026, 12, day, h, m, 0);

        Assert.Equal("", Due(store.TakeDueReminders(at(7, 8, 0), 10)));       // a week before the dentist, but before 09:00
        Assert.Equal("a7", Due(store.TakeDueReminders(at(7, 9, 0), 10)));
        Assert.Equal("", Due(store.TakeDueReminders(at(7, 12, 0), 10)));      // once
        Assert.Equal("c0", Due(store.TakeDueReminders(at(7, 23, 56), 10)));   // just after midnight: from the day before
        Assert.Equal("b0", Due(store.TakeDueReminders(at(8, 9, 30), 10)));    // all day: from 09:00
        Assert.Equal("a1", Due(store.TakeDueReminders(at(13, 9, 0), 10)));
        Assert.Equal("", Due(store.TakeDueReminders(at(14, 9, 49), 10)));
        Assert.Equal("a0", Due(store.TakeDueReminders(at(14, 9, 50), 10)));
        Assert.Equal("", Due(store.TakeDueReminders(at(14, 10, 0), 10)));     // started

        store.Save(new("a", "Dentist", "2026-12-14", "11:00", null, "", [1, 7])); // moved: reminded of again
        Assert.Equal("a0", Due(store.TakeDueReminders(at(14, 10, 55), 10)));
        Assert.Equal([1, 7], store.Range("2026-12-14", "2026-12-14").Single().Early!);
    }

    [Fact]
    public void OffMeansOnlyTheEarlyOnes()
    {
        using var store = new EventStore(_db);
        store.Save(new("a", "Dentist", "2026-12-14", "10:00", null, "", [1]));
        Assert.Equal("", Due(store.TakeDueReminders(new DateTime(2026, 12, 14, 9, 55, 0), 0)));
        Assert.Equal("a1", Due(store.TakeDueReminders(new DateTime(2026, 12, 13, 9, 0, 0), 0)));
    }

    [Fact]
    public void AcceptsOnlyTheEarlyChoices()
    {
        bool Ok(string early) => EventStore.TryParse(JsonDocument.Parse($$"""{"title":"x","date":"2026-12-14","early":{{early}}}""").RootElement, out _);
        Assert.True(Ok("[1,2,7,14,30]"));
        Assert.True(Ok("[]"));
        Assert.False(Ok("[3]"));
        Assert.False(Ok("[\"1\"]"));
    }
}

/// <summary>The assistant: what the page may offer the model, and reading what the models answer.</summary>
public sealed class AssistantTests
{
    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static readonly Verti.Assistant.ToolSpec[] Tools =
    [
        new("todo_add", "Add a to-do.", Json("""{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}""")),
        new("todo_list", "List the to-dos.", Json("""{"type":"object","properties":{}}""")),
    ];

    [Fact]
    public void AcceptsTheCardsActions()
    {
        var tools = MainWindow.ParseTools(Json("""{"tools":[{"name":"todo_add","description":"Add.","parameters":{"type":"object"}}]}"""));
        Assert.Equal("todo_add", Assert.Single(tools!).Name);
    }

    [Theory]
    [InlineData("""{"tools":[{"name":"Todo add","description":"x","parameters":{}}]}""")]                    // not a name
    [InlineData("""{"tools":[{"name":"todo_add","description":"x","parameters":"{}"}]}""")]                  // not a schema object
    [InlineData("""{"tools":[{"name":"todo_add","description":"x","parameters":{}},{"name":"todo_add","description":"y","parameters":{}}]}""")] // twice
    [InlineData("""{"tools":{}}""")]
    [InlineData("""{}""")]
    public void RefusesOddActions(string json) => Assert.Null(MainWindow.ParseTools(Json(json)));

    // A key typed for one server must not go to another: the host forgets it when the address moves to another server.
    [Theory]
    [InlineData("https://api.openai.com/v1", "https://api.openai.com/v1/", true)]
    [InlineData("https://api.openai.com/v1", "https://API.openai.com/v2", true)]
    [InlineData("https://api.openai.com/v1", "https://openrouter.ai/api/v1", false)]
    [InlineData("http://localhost:11434/v1", "http://localhost:1234/v1", false)]
    [InlineData("http://192.168.1.20:11434/v1", "https://192.168.1.20:11434/v1", false)]
    [InlineData("https://api.openai.com/v1", "", false)]
    public void AKeyStaysWithItsServer(string from, string to, bool same) => Assert.Equal(same, Verti.Assistant.ApiKeys.SameServer(from, to));

    [Fact]
    public void ReadsAServersToolCalls()
    {
        var reply = Verti.Assistant.OpenAiModel.Parse("""
            {"choices":[{"message":{"content":null,"tool_calls":[
              {"id":"c1","type":"function","function":{"name":"todo_add","arguments":"{\"text\":\"milk\"}"}},
              {"id":"c2","type":"function","function":{"name":"todo_list","arguments":""}}]}}]}
            """);
        Assert.Equal(["c1", "c2"], reply.Calls.Select(c => c.Id));
        Assert.Equal("milk", reply.Calls[0].Args.GetProperty("text").GetString());
        Assert.Equal(JsonValueKind.Object, reply.Calls[1].Args.ValueKind);
        Assert.Throws<Verti.Assistant.ChatException>(() => Verti.Assistant.OpenAiModel.Parse("""{"error":"x"}"""));
    }

    [Theory]
    [InlineData("{\"a\":1}", 1)]
    [InlineData("\"{\\\"a\\\":1}\"", 1)] // double-encoded, as some servers send it
    [InlineData("", 0)]
    [InlineData("[1]", 0)]
    [InlineData("{oops", 0)]
    public void ArgumentsAreAlwaysAnObject(string json, int count)
    {
        var args = Verti.Assistant.Agent.ArgsObject(json);
        Assert.Equal(JsonValueKind.Object, args.ValueKind);
        Assert.Equal(count, args.EnumerateObject().Count());
    }

    [Theory]
    [InlineData(" [Music] Add bread to my to-dos (laughs) ", "Add bread to my to-dos")]
    [InlineData("Thank you.", "")]
    [InlineData("[BLANK_AUDIO]", "")]
    [InlineData("Yarın ne var?", "Yarın ne var?")]
    public void DropsWhatWhisperMakesUp(string heard, string kept) => Assert.Equal(kept, Verti.Assistant.SpeechToText.Clean(heard));

    private sealed class Script(params Verti.Assistant.Reply[] replies) : Verti.Assistant.IChatModel
    {
        private int _next;
        public int Asked => _next;
        public Task<Verti.Assistant.Reply> Next(string system, IReadOnlyList<Verti.Assistant.Turn> turns, IReadOnlyList<Verti.Assistant.ToolSpec> tools, CancellationToken cancel) =>
            Task.FromResult(replies[Math.Min(_next++, replies.Length - 1)]);
    }

    [Fact]
    public async Task RunsTheActionsInOrderThenAnswers()
    {
        var empty = Verti.Assistant.Agent.Empty;
        var model = new Script(
            new("", [new("1", "todo_add", empty), new("2", "nope", empty), new("3", "todo_list", empty)]),
            new("Added.", []));
        var ran = new List<string>();
        var answer = await Verti.Assistant.Agent.Run(model, "", "add bread", Tools, call => { ran.Add(call.Name); return Task.FromResult("{}"); }, CancellationToken.None);
        Assert.Equal("Added.", answer);
        Assert.Equal(["todo_add", "todo_list"], ran); // an action that wasn't offered never runs
    }

    /// <summary>Answers each request with what it was shown, so a test sees what the model saw.</summary>
    private sealed class Echo : Verti.Assistant.IChatModel
    {
        public List<IReadOnlyList<Verti.Assistant.Turn>> Seen { get; } = [];
        public Task<Verti.Assistant.Reply> Next(string system, IReadOnlyList<Verti.Assistant.Turn> turns, IReadOnlyList<Verti.Assistant.ToolSpec> tools, CancellationToken cancel)
        {
            Seen.Add([.. turns]);
            return Task.FromResult(new Verti.Assistant.Reply($"answer {Seen.Count}", []));
        }
    }

    private static async Task Ask(Verti.Assistant.IChatModel model, Verti.Assistant.Conversation chat, string request, Func<Verti.Assistant.ToolCall, Task<string>>? run = null)
    {
        var (_, exchange) = await Verti.Assistant.Agent.Converse(model, "", [.. chat.Turns], request, Tools, run ?? (_ => Task.FromResult("{}")), CancellationToken.None);
        chat.Add(exchange, new DateTime(2026, 12, 22, 14, 5, 0));
    }

    [Fact]
    public async Task ARequestFollowsTheOnesBefore()
    {
        var (model, chat) = (new Echo(), new Verti.Assistant.Conversation());
        await Ask(model, chat, "what is on tomorrow?");
        await Ask(model, chat, "move it to Friday");
        Assert.Equal(["user", "assistant", "user"], model.Seen[1].Select(t => t.Role));
        Assert.Equal(["[2026-12-22 14:05] what is on tomorrow?", "answer 1", "move it to Friday"], model.Seen[1].Select(t => t.Text));
        Assert.Equal(2, chat.Count);
        chat.Clear(); // New chat
        await Ask(model, chat, "and now?");
        Assert.Equal(["and now?"], model.Seen[2].Select(t => t.Text));
    }

    [Fact]
    public async Task RemembersTheActionsWithTheirResultsCutShort()
    {
        var chat = new Verti.Assistant.Conversation();
        var model = new Script(new("", [new("1", "todo_list", Verti.Assistant.Agent.Empty)]), new("", []));
        await Ask(model, chat, "list them", _ => Task.FromResult(new string('x', 50_000)));
        Assert.Equal(["user", "assistant", "tool", "assistant"], chat.Turns.Select(t => t.Role));
        Assert.Equal("1", chat.Turns[2].Results![0].Call.Id); // the result stays with its call
        Assert.InRange(chat.Turns[2].Results![0].Result.Length, Verti.Assistant.Conversation.MaxResultChars, Verti.Assistant.Conversation.MaxResultChars + 200);
        Assert.Equal("Done.", chat.Turns[3].Text); // an empty answer is never sent back empty
    }

    [Fact]
    public async Task ForgetsTheOldestRequestsWhole()
    {
        var (model, chat) = (new Echo(), new Verti.Assistant.Conversation());
        for (var i = 0; i < Verti.Assistant.Conversation.MaxExchanges + 5; i++) await Ask(model, chat, $"request {i}");
        Assert.Equal(Verti.Assistant.Conversation.MaxExchanges, chat.Count);
        Assert.Equal("user", chat.Turns[0].Role);
        Assert.EndsWith("request 5", chat.Turns[0].Text);
        // Too long in all: old requests go, the newest always stays, and never half a request.
        for (var i = 0; i < 20; i++)
        {
            var listing = new Script(new("", [new("1", "todo_list", Verti.Assistant.Agent.Empty), new("2", "todo_list", Verti.Assistant.Agent.Empty)]), new("ok", []));
            await Ask(listing, chat, new string('y', 900), _ => Task.FromResult(new string('x', 5_000)));
        }
        Assert.InRange(chat.Count, 1, Verti.Assistant.Conversation.MaxExchanges - 1);
        Assert.Equal("user", chat.Turns[0].Role);
        Assert.Equal("assistant", chat.Turns[^1].Role);
        Assert.Equal(chat.Turns.Count(t => t.Role == "tool"), chat.Turns.Count(t => t.Calls is { Count: > 0 }));
    }

    [Fact]
    public async Task TheConversationGoesOnAfterARestart()
    {
        var path = Path.Combine(Path.GetTempPath(), $"verti-chat-{Guid.NewGuid():N}.json");
        try
        {
            var chat = new Verti.Assistant.Conversation(path);
            var model = new Script(new("Looking.", [new("7", "todo_list", JsonSerializer.SerializeToElement(new { item = "süt" }))]), new("**Süt** is on it.", []));
            await Ask(model, chat, "is milk on my list?", _ => Task.FromResult("""{"items":[{"id":"a","text":"Süt"}]}"""));

            var again = new Verti.Assistant.Conversation(path);
            Assert.Equal(chat.Turns.Select(t => (t.Role, t.Text)), again.Turns.Select(t => (t.Role, t.Text)));
            Assert.Equal("süt", again.Turns[1].Calls![0].Args.GetProperty("item").GetString());
            Assert.Equal(("7", """{"items":[{"id":"a","text":"Süt"}]}"""), (again.Turns[2].Results![0].Call.Id, again.Turns[2].Results![0].Result));

            again.Clear();
            Assert.False(File.Exists(path));
            File.WriteAllText(path, "not json");
            Assert.Empty(new Verti.Assistant.Conversation(path).Turns); // a damaged file is a new chat, not a crash
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public async Task StopsAfterTheLastRound()
    {
        var model = new Script(new Verti.Assistant.Reply("", [new("1", "todo_list", Verti.Assistant.Agent.Empty)]));
        await Verti.Assistant.Agent.Run(model, "", "loop", Tools, _ => Task.FromResult("{}"), CancellationToken.None);
        Assert.Equal(Verti.Assistant.Agent.MaxRounds + 1, model.Asked);
    }

    [Fact]
    public void ARequestEndsAtAPauseAfterSpeech()
    {
        var u = new Verti.Assistant.Utterance();
        var quiet = new short[1280];
        var loud = Enumerable.Range(0, 1280).Select(i => (short)(i % 2 == 0 ? 3000 : -3000)).ToArray();
        u.Add(quiet);
        for (var i = 0; i < 10; i++) Assert.False(u.Add(loud)); // 0.8 s of speech
        Assert.True(u.HasSpeech);
        for (var i = 0; i < 12; i++) Assert.False(u.Add(quiet)); // a pause between words (0.96 s) doesn't end it
        var done = false;
        for (var i = 0; i < 4 && !done; i++) done = u.Add(quiet); // 1.2 s of quiet does
        Assert.True(done);
    }

    [Fact]
    public void SilenceGivesUp()
    {
        var u = new Verti.Assistant.Utterance();
        var quiet = new short[1280];
        var done = false;
        for (var i = 0; i < 100 && !done; i++) done = u.Add(quiet);
        Assert.True(done);
        Assert.False(u.HasSpeech);
    }

    [Theory]
    [InlineData("Yarın saat 14:00'te diş hekimi var.", "en", "tr")]
    [InlineData("Süt ekledim.", "en", "tr")]
    [InlineData("I added milk to your to-dos.", "tr", "en")]
    [InlineData("OK", "tr", "tr")]
    [InlineData("OK", "en", "en")]
    public void TheReplyIsReadInItsOwnLanguage(string reply, string fallback, string language) =>
        Assert.Equal(language, Verti.Assistant.Voice.LanguageOf(reply, fallback));

    [Fact]
    public void MarkdownIsNotReadAloud() =>
        Assert.Equal("Today: Dentist at 14:00. Call mum. See the site.",
            Verti.Assistant.Voice.Speakable("Today:\n- **Dentist** at 14:00\n- Call `mum`.\n\n```\ncode\n```\nSee the [site](https://x.y)."));

    [Fact]
    public void AVoiceIsUnpackedIntoItsOwnFolder()
    {
        var voice = Verti.Assistant.ModelFiles.VoiceFor("tr", "fettah");
        Assert.Equal("voice-tr-fettah", voice.Id);
        Assert.True(voice.IsArchive);
        Assert.Equal("vits-piper-tr_TR-fettah-medium", Path.GetFileName(Verti.Assistant.ModelFiles.PathOf(voice)));
        Assert.Equal("voice-en-ryan", Verti.Assistant.ModelFiles.VoiceFor("en", "nobody").Id); // unknown: the first
    }

    [Fact]
    public void EveryModelLinkIsAFixedVersionWithAHash()
    {
        foreach (var f in Verti.Assistant.ModelFiles.All)
        {
            Assert.Matches("^[0-9a-f]{64}$", f.Sha256);
            Assert.True(f.Size > 0, f.Id);
            // Hugging Face: a commit, never a branch. GitHub: a release's file.
            Assert.Matches("^https://(huggingface\\.co/[^/]+/[^/]+/resolve/[0-9a-f]{40}/|github\\.com/[^/]+/[^/]+/releases/download/[^/]+/)[^/]+$", f.Url);
        }
        Assert.Equal(Verti.Assistant.ModelFiles.All.Length, Verti.Assistant.ModelFiles.All.Select(f => f.Sha256).Distinct().Count());
    }

    [Fact]
    public async Task ADownloadMustHaveItsSizeAndHash()
    {
        var path = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.bin");
        try
        {
            await File.WriteAllTextAsync(path, "abc");
            // SHA-256 of "abc"
            var model = new Verti.Assistant.ModelFile("t", "T", "t.bin", "https://example.invalid/t.bin", 3, "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD");
            Assert.True(await Verti.Assistant.ModelFiles.Matches(model, path));
            Assert.False(await Verti.Assistant.ModelFiles.Matches(model with { Sha256 = new string('0', 64) }, path));
            await File.WriteAllTextAsync(path, "abd"); // same size, other content
            Assert.False(await Verti.Assistant.ModelFiles.Matches(model, path));
            await File.WriteAllTextAsync(path, "abcd");
            Assert.False(await Verti.Assistant.ModelFiles.Matches(model, path));
        }
        finally { File.Delete(path); }
    }
}

/// <summary>Sync between devices: two devices' databases merged through their records, without Drive.</summary>
public sealed class DeviceSyncTests : IDisposable
{
    private readonly string _pc = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");
    private readonly string _laptop = Path.Combine(Path.GetTempPath(), $"verti-test-{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_pc);
        File.Delete(_laptop);
    }

    private sealed class Device : IDisposable
    {
        public readonly string Id;
        public readonly AppSettings Settings = new();
        public readonly Dictionary<string, SyncEntry> Index = [];
        public readonly Microsoft.Data.Sqlite.SqliteConnection Db;
        public readonly PlanStore Plans;
        public readonly SubscriptionStore Subs;
        public readonly HydrationStore Water;
        public readonly FinanceStore Finance;
        public readonly DietStore Diet;
        public readonly CustomCardStore Custom;
        private bool _synced;

        public Device(string id, string path)
        {
            Id = id;
            (Plans, Subs, Water, Finance, Diet, Custom) = (new(path), new(path), new(path), new(path), new(path), new(path));
            Db = new($"Data Source={path}");
            Db.Open();
        }

        /// <summary>One sync at time `now` against the other devices' indexes; returns what changed here.</summary>
        public HashSet<string> Sync(long now, params Device[] others)
        {
            DeviceSyncData.Record(Index, DeviceSyncData.Collect(Db, Settings, new DateTime(2026, 12, 15)), now, !_synced, others.Any(o => o._synced));
            _synced = true;
            var changes = DeviceSyncData.Merge(Index, Id, others.Select(o => (o.Id, new Dictionary<string, SyncEntry>(o.Index))));
            var skipped = new List<string>();
            var changed = DeviceSyncData.Apply(Db, Settings, changes, skipped);
            foreach (var key in skipped) Index.Remove(key); // as DeviceSync does
            return changed;
        }

        public void Dispose()
        {
            Db.Dispose(); Plans.Dispose(); Subs.Dispose(); Water.Dispose(); Finance.Dispose(); Diet.Dispose(); Custom.Dispose();
        }
    }

    [Fact]
    public void EachAccountKeepsItsOwnStateSoSwitchingBackDoesNotStartOver()
    {
        var dir = Directory.CreateTempSubdirectory("verti-test-").FullName;
        try
        {
            var (first, second) = (new GoogleAccount("key-1", "Me@Example.com"), new GoogleAccount("key-2", "other@example.com"));
            var fresh = DeviceSync.LoadState(dir, first);
            Assert.False(fresh.Synced);
            fresh.Index["plans/a"] = new(5, new JsonObject { ["title"] = "A" });
            DeviceSync.SaveState(dir, fresh with { Synced = true });

            var other = DeviceSync.LoadState(dir, second); // the second account: its own, empty set, on the same device
            Assert.Equal(fresh.Device, other.Device);
            Assert.False(other.Synced);
            Assert.Empty(other.Index);
            DeviceSync.SaveState(dir, other with { Synced = true });

            var back = DeviceSync.LoadState(dir, new GoogleAccount("key-3", "me@example.com")); // back, even signed in anew
            Assert.True(back.Synced);
            Assert.Equal(5, back.Index["plans/a"].At);
            Assert.Equal(fresh.Device, back.Device);
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void TheOneStateFileOfBeforeMovesToItsAccount()
    {
        var dir = Directory.CreateTempSubdirectory("verti-test-").FullName;
        try
        {
            var legacy = Path.Combine(dir, "device-sync.json");
            File.WriteAllText(legacy, """{"device":"d1","account":"me@example.com","synced":true,"records":{"plans/a":{"at":5,"d":{"title":"A"}}}}""");
            var other = DeviceSync.LoadState(dir, new GoogleAccount("k", "other@example.com"));
            Assert.Equal(("d1", false, 0), (other.Device, other.Synced, other.Index.Count)); // the device id is kept, the records aren't the other account's
            DeviceSync.SaveState(dir, other);
            Assert.True(File.Exists(legacy)); // still there for its own account

            var mine = DeviceSync.LoadState(dir, new GoogleAccount("k2", "me@example.com"));
            Assert.Equal(("d1", true, 1), (mine.Device, mine.Synced, mine.Index.Count));
            DeviceSync.SaveState(dir, mine);
            Assert.False(File.Exists(legacy));
            Assert.Single(DeviceSync.LoadState(dir, new GoogleAccount("k2", "me@example.com")).Index);
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void DailyRowsStopCarryingAfterAboutAYearWithoutBeingDeleted()
    {
        using var pc = new Device("pc", _pc);
        using var laptop = new Device("laptop", _laptop);
        pc.Water.Add(new DateTime(2025, 3, 1, 8, 0, 0), 250);
        pc.Water.Add(new DateTime(2026, 12, 10, 8, 0, 0), 300);
        const string old = "drinks/2025-03-01T08:00:00.000|250", recent = "drinks/2026-12-10T08:00:00.000|300";

        // While the old drink was young it was in the index (and in the laptop's, which never updated Verti).
        var before = new DateTime(2025, 6, 1);
        DeviceSyncData.Record(pc.Index, DeviceSyncData.Collect(pc.Db, pc.Settings, before), 10, true, false);
        Assert.Contains(old, pc.Index.Keys);
        var stale = new Dictionary<string, SyncEntry> { [old] = new(10, new JsonObject()), ["drinks/2025-02-01T08:00:00.000|100"] = new(10, new JsonObject()) };

        var today = new DateTime(2026, 12, 15);
        var local = DeviceSyncData.Collect(pc.Db, pc.Settings, today);
        Assert.DoesNotContain(old, local.Keys);
        Assert.Contains(recent, local.Keys);
        DeviceSyncData.DropAged(pc.Index, today);
        DeviceSyncData.Record(pc.Index, local, 20, false, false);
        Assert.DoesNotContain(old, pc.Index.Keys); // gone from what is synced, and not as a deletion
        Assert.Empty(DeviceSyncData.Merge(pc.Index, "pc", [("laptop", stale)], today)); // an old file's old rows don't come back in
        Assert.DoesNotContain(old, pc.Index.Keys);

        // The laptop, syncing the same day, isn't told to delete anything, and both drinks are still on the PC.
        DeviceSyncData.Record(laptop.Index, DeviceSyncData.Collect(laptop.Db, laptop.Settings, today), 30, true, true);
        var changes = DeviceSyncData.Merge(laptop.Index, "laptop", [("pc", pc.Index)], today);
        Assert.DoesNotContain(changes, c => c.Value is null);
        Assert.Contains(recent, changes.Keys);
        using var count = pc.Db.CreateCommand();
        count.CommandText = "SELECT COUNT(*) FROM drinks";
        Assert.Equal(2L, count.ExecuteScalar());
    }

    [Fact]
    public void TheSameAccountSignedInAgainIsNotAnotherAccount()
    {
        var before = new GoogleAccount("key-1", "me@example.com");
        var again = new GoogleAccount("key-2", "me@example.com"); // "Add the account again": a new key
        Assert.True(DeviceSync.SameAccount("me@example.com", again));
        Assert.True(DeviceSync.SameAccount("key-1", before));     // a state file from before held the key
        Assert.False(DeviceSync.SameAccount("me@example.com", new GoogleAccount("key-3", "other@example.com")));
        Assert.False(DeviceSync.SameAccount(null, again));
    }

    [Fact]
    public void AFileNoDeviceWroteForAYearIsNotRead()
    {
        var now = new DateTimeOffset(2026, 12, 20, 0, 0, 0, TimeSpan.Zero);
        Assert.False(DeviceSync.IsAbandoned(now.AddDays(-364), now));
        Assert.True(DeviceSync.IsAbandoned(now.AddDays(-366), now));
        Assert.False(DeviceSync.IsAbandoned(null, now)); // Drive gave no time: read it, as before
    }

    [Fact]
    public void ALaptopJoiningKeepsItsOwnThemesAndThePcGetsThem()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        var colors = new[] { "bg", "card", "line", "text", "muted", "accent", "on-accent", "track", "soft", "clock" }.ToDictionary(k => k, _ => "#202020");
        laptop.Settings.CustomThemes.Add(new() { Id = "my-theme", Name = "My theme", Colors = colors });
        pc.Sync(1000);

        laptop.Sync(2000, pc);
        Assert.Equal(["my-theme"], laptop.Settings.CustomThemes.Select(t => t.Id));
        pc.Sync(3000, laptop);
        Assert.Equal(["my-theme"], pc.Settings.CustomThemes.Select(t => t.Id));

        // A theme deleted later still goes away on the other device.
        pc.Settings.CustomThemes.Clear();
        pc.Sync(4000, laptop);
        laptop.Sync(5000, pc);
        Assert.Empty(laptop.Settings.CustomThemes);
    }

    [Fact]
    public void CustomCardsAndTheirDaysCarry()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        pc.Custom.Save(new CustomCard("c1", "Reading", "progress", 20, "pages", 5, ""));
        pc.Custom.Log("c1", new DateTime(2026, 12, 14), 12);
        pc.Sync(1000);
        var changed = laptop.Sync(2000, pc);
        Assert.Contains("custom_cards", changed);
        Assert.Contains("custom_values", changed);
        Assert.Equal("Reading", laptop.Custom.All().Single().Name);
        Assert.Contains("\"2026-12-14\":12", JsonSerializer.Serialize(laptop.Custom.State(new DateTime(2026, 12, 15))));

        pc.Custom.Delete("c1");
        pc.Sync(3000, laptop);
        laptop.Sync(4000, pc);
        Assert.Empty(laptop.Custom.All());
    }

    [Fact]
    public void ALaptopJoiningGetsThePcsDataAndKeepsItsOwn()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        pc.Settings.Theme = "ember";
        pc.Settings.HydrationTarget = 2500;
        pc.Plans.Save(new Plan("p1", "Learn Rust", [new("m1", "Read the book", true), new("m2", "Write a CLI", false)]));
        pc.Subs.Save(new Subscription("s1", "Netflix", 229.99m, "TRY", "month", new DateTime(2026, 1, 5)));
        pc.Water.Add(new DateTime(2026, 12, 14, 10, 0, 0), 250);
        pc.Finance.Add(new FinanceItem("currency:USD", "currency", "USD", "US dollar"));
        pc.Finance.SetPrice("currency:USD", new DateTime(2026, 12, 14), 42.5, 0.1, new DateTime(2026, 12, 14, 18, 0, 0));
        pc.Finance.SetPrice("currency:USD", new DateTime(2026, 12, 15), 42.7, 0.2, new DateTime(2026, 12, 15, 9, 0, 0)); // today: not carried
        pc.Sync(1000);

        laptop.Plans.Save(new Plan("p2", "Run 10 km", []));
        var changed = laptop.Sync(2000, pc);

        Assert.Equal("ember", laptop.Settings.Theme);
        Assert.Equal(2500, laptop.Settings.HydrationTarget);
        Assert.Contains("settings:Theme", changed);
        Assert.Equal(["p1", "p2"], laptop.Plans.All().Select(p => p.Id).Order());
        var rust = laptop.Plans.All().Single(p => p.Id == "p1");
        Assert.Equal(["Read the book", "Write a CLI"], rust.Milestones.Select(m => m.Text));
        Assert.True(rust.Milestones[0].Done);
        Assert.Equal(229.99m, laptop.Subs.All().Single().Price);
        Assert.Equal(250, laptop.Water.Days(new DateTime(2026, 12, 14), 1)[0]);
        Assert.Equal(["2026-12-14"], laptop.Finance.History("currency:USD", new DateTime(2026, 12, 1), new DateTime(2026, 12, 31)).Select(p => p.Date));

        // The PC gets the laptop's plan, and keeps its theme (the laptop's default lost, being older).
        pc.Sync(3000, laptop);
        Assert.Equal(["p1", "p2"], pc.Plans.All().Select(p => p.Id).Order());
        Assert.Equal("ember", pc.Settings.Theme);

        // Settled: syncing again changes nothing on either side.
        Assert.Empty(pc.Sync(4000, laptop));
        Assert.Empty(laptop.Sync(5000, pc));
    }

    [Fact]
    public void DeletionsAndTheNewestEditCarry()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        pc.Plans.Save(new Plan("p1", "Old title", []));
        pc.Subs.Save(new Subscription("s1", "Spotify", 59.99m, "TRY", "month", new DateTime(2026, 1, 5)));
        pc.Water.Add(new DateTime(2026, 12, 14, 10, 0, 0), 500);
        pc.Sync(1000);
        laptop.Sync(2000, pc);

        pc.Plans.Save(new Plan("p1", "PC title", []));
        pc.Sync(3000, laptop);
        laptop.Plans.Save(new Plan("p1", "Laptop title", [])); // edited later
        laptop.Subs.Delete("s1");
        laptop.Water.UndoLast(new DateTime(2026, 12, 14, 23, 0, 0));
        laptop.Sync(4000, pc);
        pc.Sync(5000, laptop);

        Assert.Equal("Laptop title", pc.Plans.All().Single().Title);
        Assert.Empty(pc.Subs.All());
        Assert.Equal(0, pc.Water.Days(new DateTime(2026, 12, 14), 1)[0]);
        Assert.Empty(laptop.Sync(6000, pc));
    }

    [Fact]
    public void ABadSettingFromAnotherDeviceIsIgnored()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        pc.Sync(1000);
        pc.Index["settings/HeadingFont"] = new(5000, new System.Text.Json.Nodes.JsonObject { ["v"] = "x; } body { display: none" });
        pc.Index["settings/MonitorDevice"] = new(5000, new System.Text.Json.Nodes.JsonObject { ["v"] = @"\\.\DISPLAY9" });
        laptop.Sync(6000, pc);
        Assert.Equal("Space Grotesk", laptop.Settings.HeadingFont);
        Assert.Null(laptop.Settings.MonitorDevice);
    }

    [Fact]
    public void ARowThatCannotBeWrittenHereIsNotSentOnAsDeleted()
    {
        using var pc = new Device("a", _pc);
        using var laptop = new Device("b", _laptop);
        pc.Sync(1000);
        var row = new System.Text.Json.Nodes.JsonObject { ["name"] = "Netflix" };
        pc.Index["subscriptions/one|part|too|many"] = new(5000, row.DeepClone()); // a key this version can't write
        pc.Index["some_newer_table/x"] = new(5000, row.DeepClone());              // a table this version doesn't have
        laptop.Sync(6000, pc);
        laptop.Sync(7000, pc);
        foreach (var key in new[] { "subscriptions/one|part|too|many", "some_newer_table/x" })
            Assert.False(laptop.Index.TryGetValue(key, out var e) && e.D is null, key + " became a deletion");
    }

    [Fact]
    public void TheFileReadsBackAsWritten()
    {
        var index = new Dictionary<string, SyncEntry>
        {
            ["plans/p1"] = new(12, new System.Text.Json.Nodes.JsonObject { ["title"] = "Ş ğ" }),
            ["drinks/2026-12-14T10:00:00|250"] = new(13, null),
        };
        var back = DeviceSync.ReadIndex(System.Text.Json.Nodes.JsonNode.Parse(DeviceSync.WriteIndex("a", index))!["records"] as System.Text.Json.Nodes.JsonObject);
        Assert.Equal(index.Keys.Order(), back.Keys.Order());
        Assert.True(index.All(p => back[p.Key].At == p.Value.At && DeviceSyncData.Same(back[p.Key].D, p.Value.D)));
    }
}

public class DesktopWallpaperTests
{
    [Fact]
    public void AWallpaperWhoseFileIsGoneIsShownFromWindowsCopy()
    {
        var dir = Directory.CreateTempSubdirectory("verti-wallpaper-").FullName;
        try
        {
            var file = Path.Combine(dir, "picture.jpg");
            var copy = Path.Combine(dir, "TranscodedWallpaper");
            Assert.Null(DesktopWallpaper.Existing(file, copy));
            File.WriteAllText(copy, "x");
            Assert.Equal(copy, DesktopWallpaper.Existing(file, copy));
            File.WriteAllText(file, "x");
            Assert.Equal(file, DesktopWallpaper.Existing(file, copy));
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void A_chosen_monitor_is_found_by_its_id_whatever_number_Windows_gives_it()
    {
        static Verti.Native.Win32.RECT R(int l, int t, int w, int h) => new() { Left = l, Top = t, Right = l + w, Bottom = t + h };
        var wide = new MonitorInfo(@"\\.\DISPLAY1", R(0, 0, 1920, 1080), R(0, 0, 1920, 1040), true, "wide");
        var tall = new MonitorInfo(@"\\.\DISPLAY2", R(1920, 0, 1080, 1920), R(1920, 0, 1080, 1880), false, "tall");
        var wide2 = wide with { Id = "wide2", IsPrimary = false };
        // Chosen while the tall screen was DISPLAY1: after a restart that name is the wide one's.
        Assert.Same(tall, MonitorService.Pick([wide, tall], "tall", @"\\.\DISPLAY1"));
        Assert.Same(wide, MonitorService.Pick([wide, tall], "wide", @"\\.\DISPLAY2"));
        Assert.Same(wide, MonitorService.Pick([wide, tall], null, @"\\.\DISPLAY1")); // a choice from before ids
        Assert.Same(tall, MonitorService.Pick([wide, tall], null, null));              // none: the portrait one
        Assert.Same(tall, MonitorService.Pick([wide, tall], "gone", @"\\.\DISPLAY1")); // unplugged: not the name's screen
        Assert.Same(wide, MonitorService.Pick([wide2, wide], "gone", null));           // no portrait: the main one
    }

    [Fact]
    public void WallpaperPlaceIsCheckedAgainstTheDesktopsOtherLayers()
    {
        static Verti.Native.Win32.RECT R(int l, int t, int w, int h) => new() { Left = l, Top = t, Right = l + w, Bottom = t + h };
        var icons = new WallpaperHost.Layer("SHELLDLL_DefView", true, R(0, 0, 3000, 1920));
        var verti = new WallpaperHost.Layer("HwndWrapper", true, R(1920, 0, 1080, 1919), IsVerti: true);
        var windows = new WallpaperHost.Layer("WorkerW", true, R(0, 0, 3000, 1920)); // Windows' own wallpaper
        Assert.Null(WallpaperHost.Misplaced([icons, verti, windows]));
        // Explorer laid the desktop out again (login, a monitor back on) and its wallpaper came up over Verti.
        Assert.Equal("under a WorkerW window", WallpaperHost.Misplaced([icons, windows, verti]));
        Assert.Equal("above the icons", WallpaperHost.Misplaced([verti, icons, windows]));
        Assert.Equal("the icons moved to another window", WallpaperHost.Misplaced([windows, verti]));
        // What is hidden, or only on another screen, covers nothing.
        Assert.Null(WallpaperHost.Misplaced([icons, windows with { Visible = false }, verti]));
        Assert.Null(WallpaperHost.Misplaced([icons, windows with { Rect = R(0, 0, 1920, 1080) }, verti]));
        Assert.Null(WallpaperHost.Misplaced([icons, windows])); // Verti not in the list: nothing to say
    }
}

public sealed class FeaturesTests
{
    [Fact]
    public void Custom_cards_are_left_out_of_this_release_and_their_messages_ignored()
    {
        Assert.False(Features.CustomCards); // 2.0 ships without them (owner, 2026-12-25); true brings them back
        foreach (var type in new[] { "saveCustomCard", "showCommands", "allowCommand", "runCommand", "previewCard", "saveCardData", "getCardCode", "logCustom", "deleteCustomCard", "getCustomCards" })
            Assert.True(Features.Off(type), type);
        foreach (var type in new[] { "ready", "saveTodo", "saveLayout", "assistantAsk" }) Assert.False(Features.Off(type), type);
    }

    [Fact]
    public void The_guide_loses_its_custom_card_parts_only_when_they_are_left_out()
    {
        const string guide = "- Music\n<!-- custom-cards -->\n- Own cards (`my_card_make`)\n<!-- /custom-cards -->\n- Pages\n\n<!-- custom-cards -->\n## Building a card\nmy_card_build\n\n<!-- /custom-cards -->\n## Rules\n";
        Assert.Equal("- Music\n- Pages\n\n## Rules\n", Features.Guide(guide, false));
        Assert.Equal("- Music\n- Own cards (`my_card_make`)\n- Pages\n\n## Building a card\nmy_card_build\n\n## Rules\n", Features.Guide(guide, true));
        Assert.Equal("no marks", Features.Guide("no marks", false));
        Assert.Equal("an open mark alone ", Features.Guide("an open mark alone <!-- custom-cards -->", false));
    }

    [Fact]
    public void The_shipped_guide_names_no_custom_card_action_when_they_are_left_out()
    {
        var file = Path.Combine(AppContext.BaseDirectory, "assistant", "GUIDE.md");
        Assert.True(File.Exists(file), file);
        var guide = Features.Guide(File.ReadAllText(file), false);
        Assert.DoesNotContain("my_card", guide);
        Assert.DoesNotContain("custom-cards", guide);
        Assert.Contains("## Rules", guide);
        Assert.Contains("my_card_build", Features.Guide(File.ReadAllText(file), true));
    }
}
