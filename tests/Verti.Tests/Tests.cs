using System.IO;
using System.Text.Json;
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
