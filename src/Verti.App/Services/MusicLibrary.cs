using System.IO;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using Windows.Storage;
using Windows.Storage.FileProperties;

namespace Verti.Services;

/// <summary>
/// A song of the music folders. `Url` plays it and is its id; `Number` is the track number (0 = none); `Genre` is its
/// genres joined with "; " ("" = none); `Year` 0 = none; `Added` is when the file came into the folder (its creation
/// time, ms since 1970 UTC).
/// </summary>
public sealed record Track(string Url, string Title, string Artist, string AlbumArtist, string Album, int Number, long DurationMs,
    string Genre, int Year, long Added);

/// <summary>
/// The music card's own songs: every audio file in the music folders and their subfolders, served at
/// https://music.verti.local/&lt;folder index&gt;/&lt;path&gt; and their covers at …/art/&lt;folder index&gt;/&lt;path&gt;
/// (<see cref="FolderFiles"/>). Tags come from Windows' music properties and are kept in the `tracks` table of
/// verti.db, so a scan only reads files that are new or changed.
/// </summary>
public sealed partial class MusicLibrary : IDisposable
{
    public const string Origin = "https://music.verti.local/";
    public const string ArtOrigin = Origin + "art/";
    private const int MaxTracks = 20_000;
    // What WebView2 can play; WMA and Apple Lossless can't be.
    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        [".mp3"] = "audio/mpeg", [".m4a"] = "audio/mp4", [".aac"] = "audio/aac", [".flac"] = "audio/flac",
        [".ogg"] = "audio/ogg", [".opus"] = "audio/ogg", [".wav"] = "audio/wav",
    };

    private sealed record Row(long Size, long Modified, string Title, string Artist, string AlbumArtist, string Album, int Number, long DurationMs,
        string? Genre, int Year); // Genre null: a row from before genres were read, so its tags are read again

    private readonly SqliteConnection _db;

    public MusicLibrary(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS tracks (
              path         TEXT PRIMARY KEY,
              size         INTEGER NOT NULL,
              modified     INTEGER NOT NULL, -- last write time, UTC ticks
              title        TEXT NOT NULL,
              artist       TEXT NOT NULL,
              album_artist TEXT NOT NULL,
              album        TEXT NOT NULL,
              number       INTEGER NOT NULL,
              duration_ms  INTEGER NOT NULL
            );
            """;
        cmd.ExecuteNonQuery();
        // Genre and year came later: a table from before gets the columns, and its rows are read again (genre NULL).
        cmd.CommandText = "SELECT name FROM pragma_table_info('tracks')";
        var columns = new HashSet<string>();
        using (var r = cmd.ExecuteReader())
            while (r.Read()) columns.Add(r.GetString(0));
        if (!columns.Contains("genre"))
        {
            cmd.CommandText = "ALTER TABLE tracks ADD COLUMN genre TEXT";
            cmd.ExecuteNonQuery();
        }
        if (!columns.Contains("year"))
        {
            cmd.CommandText = "ALTER TABLE tracks ADD COLUMN year INTEGER NOT NULL DEFAULT 0";
            cmd.ExecuteNonQuery();
        }
    }

    /// <summary>
    /// The folders' songs, in folder and file order. Reads the tags of new and changed files and forgets files no longer
    /// in a folder. Slow the first time on a big library (a few ms a file): call off the UI thread, one scan at a time.
    /// </summary>
    public async Task<List<Track>> Scan(IReadOnlyList<string> folders)
    {
        var known = new Dictionary<string, Row>(StringComparer.OrdinalIgnoreCase);
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT path, size, modified, title, artist, album_artist, album, number, duration_ms, genre, year FROM tracks";
            using var r = cmd.ExecuteReader();
            while (r.Read())
                known[r.GetString(0)] = new(r.GetInt64(1), r.GetInt64(2), r.GetString(3), r.GetString(4), r.GetString(5), r.GetString(6), r.GetInt32(7), r.GetInt64(8),
                    r.IsDBNull(9) ? null : r.GetString(9), r.GetInt32(10));
        }

        var tracks = new List<Track>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase); // a folder inside another chosen folder lists its files twice
        var changed = new Dictionary<string, Row>();
        foreach (var (index, file) in FolderFiles.List(folders, Types.ContainsKey))
        {
            if (tracks.Count == MaxTracks) break;
            if (!seen.Add(file)) continue;
            var info = new FileInfo(file);
            if (!known.TryGetValue(file, out var row) || row.Size != info.Length || row.Modified != info.LastWriteTimeUtc.Ticks || row.Genre is null)
                changed[file] = row = await ReadTags(file, info);
            tracks.Add(new(FolderFiles.Url(Origin, index, folders[index], file), row.Title, row.Artist, row.AlbumArtist, row.Album, row.Number, row.DurationMs,
                row.Genre ?? "", row.Year, new DateTimeOffset(info.CreationTimeUtc).ToUnixTimeMilliseconds()));
        }

        // Written in one short transaction at the end, so the scan never holds verti.db while it reads tags.
        using var tx = _db.BeginTransaction();
        foreach (var (path, row) in changed)
            Exec(tx, """
                INSERT OR REPLACE INTO tracks (path, size, modified, title, artist, album_artist, album, number, duration_ms, genre, year)
                VALUES ($path, $size, $modified, $title, $artist, $albumArtist, $album, $number, $duration, $genre, $year)
                """, ("$path", path), ("$size", row.Size), ("$modified", row.Modified), ("$title", row.Title), ("$artist", row.Artist),
                ("$albumArtist", row.AlbumArtist), ("$album", row.Album), ("$number", row.Number), ("$duration", row.DurationMs),
                ("$genre", row.Genre ?? ""), ("$year", row.Year));
        foreach (var path in known.Keys.Where(p => !seen.Contains(p)))
            Exec(tx, "DELETE FROM tracks WHERE path = $path", ("$path", path));
        tx.Commit();
        return tracks;
    }

    /// <summary>A file's tags; an untagged one is named after its file and its folder.</summary>
    private static async Task<Row> ReadTags(string file, FileInfo info)
    {
        var title = Path.GetFileNameWithoutExtension(file);
        var album = info.Directory?.Name ?? "";
        try
        {
            var p = await (await StorageFile.GetFileFromPathAsync(file)).Properties.GetMusicPropertiesAsync();
            return new(info.Length, info.LastWriteTimeUtc.Ticks, Or(p.Title, title), p.Artist.Trim(), p.AlbumArtist.Trim(), Or(p.Album, album),
                (int)p.TrackNumber, (long)p.Duration.TotalMilliseconds,
                string.Join("; ", p.Genre.Select(g => g.Trim()).Where(g => g.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase)),
                (int)p.Year);
        }
        catch (Exception ex)
        {
            DebugLog.Write($"music tags unreadable: {ex.Message}");
            return new(info.Length, info.LastWriteTimeUtc.Ticks, title, "", "", album, 0, 0, "", 0);
        }
    }

    private static string Or(string tag, string fallback) => string.IsNullOrWhiteSpace(tag) ? fallback : tag.Trim();

    /// <summary>The file and content type a song URL stands for; null unless it is a song inside one of the folders.</summary>
    public static (string Path, string Type)? Resolve(string url, IReadOnlyList<string> folders) =>
        FolderFiles.Resolve(url, Origin, folders) is { } file && Types.TryGetValue(Path.GetExtension(file), out var type) ? (file, type) : null;

    /// <summary>The song a cover URL stands for; null unless it is a song inside one of the folders.</summary>
    public static string? ResolveArt(string url, IReadOnlyList<string> folders) =>
        FolderFiles.Resolve(url, ArtOrigin, folders) is { } file && Types.ContainsKey(Path.GetExtension(file)) ? file : null;

    /// <summary>A song's cover as Windows shows it (the picture in its tags, or the folder's cover); null when it has none.</summary>
    public static async Task<(Stream Body, string Type)?> Cover(string file)
    {
        var thumb = await (await StorageFile.GetFileFromPathAsync(file)).GetThumbnailAsync(ThumbnailMode.MusicView, 256);
        if (thumb is null || thumb.Type != ThumbnailType.Image) { thumb?.Dispose(); return null; } // an icon: no cover
        return (thumb.AsStreamForRead(), thumb.ContentType);
    }

    /// <summary>
    /// The answer to a request for a song: the whole file, or the byte range the Range header asks for (the audio element
    /// asks for ranges to seek). One range only; a header it can't read gets the whole file.
    /// </summary>
    public static (Stream? Body, int Status, string Reason, string Headers) Serve(string path, string type, string? range)
    {
        var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 64 * 1024);
        var length = file.Length;
        var m = range is null ? null : RangePattern().Match(range);
        if (m is null || !m.Success || m.Groups[1].Length + m.Groups[2].Length == 0)
            return (file, 200, "OK", $"Content-Type: {type}\r\nAccept-Ranges: bytes\r\nContent-Length: {length}");

        long start, end;
        if (m.Groups[1].Length == 0) // bytes=-N: the last N bytes
        {
            start = Math.Max(0, length - long.Parse(m.Groups[2].Value));
            end = length - 1;
        }
        else
        {
            start = long.Parse(m.Groups[1].Value);
            end = m.Groups[2].Length == 0 ? length - 1 : Math.Min(long.Parse(m.Groups[2].Value), length - 1);
        }
        if (start >= length || start > end)
        {
            file.Dispose();
            return (null, 416, "Range Not Satisfiable", $"Content-Range: bytes */{length}");
        }
        file.Position = start;
        return (new Slice(file, end - start + 1), 206, "Partial Content",
            $"Content-Type: {type}\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{length}\r\nContent-Length: {end - start + 1}");
    }

    [GeneratedRegex(@"^\s*bytes=(\d{0,18})-(\d{0,18})\s*$")]
    private static partial Regex RangePattern();

    /// <summary>The next `left` bytes of a stream, then its end.</summary>
    private sealed class Slice(Stream inner, long left) : Stream
    {
        public override int Read(byte[] buffer, int offset, int count)
        {
            var n = inner.Read(buffer, offset, (int)Math.Min(count, left));
            left -= n;
            return n;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing) { if (disposing) inner.Dispose(); base.Dispose(disposing); }
    }

    private static void Exec(SqliteTransaction tx, string sql, params (string Name, object Value)[] args)
    {
        using var cmd = tx.Connection!.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }

    public void Dispose() => _db.Dispose();
}
