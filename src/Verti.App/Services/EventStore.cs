using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>A local calendar event. Date is yyyy-MM-dd, times are HH:mm local time; no Start = all day.</summary>
public sealed record CalendarEvent(string Id, string Title, string Date, string? Start, string? End, string Note);

/// <summary>Local calendar events in %AppData%\Verti\verti.db.</summary>
public sealed class EventStore : IDisposable
{
    private readonly SqliteConnection _db;

    public EventStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS events (
              id         TEXT PRIMARY KEY,
              title      TEXT NOT NULL,
              date       TEXT NOT NULL,
              start_time TEXT,
              end_time   TEXT,
              note       TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS events_date ON events(date);
            """);
    }

    public List<CalendarEvent> Range(string from, string to)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            SELECT id, title, date, start_time, end_time, note FROM events
            WHERE date BETWEEN $from AND $to ORDER BY date, start_time
            """;
        cmd.Parameters.AddWithValue("$from", from);
        cmd.Parameters.AddWithValue("$to", to);
        using var r = cmd.ExecuteReader();
        var list = new List<CalendarEvent>();
        while (r.Read())
        {
            list.Add(new(r.GetString(0), r.GetString(1), r.GetString(2),
                r.IsDBNull(3) ? null : r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4), r.GetString(5)));
        }
        return list;
    }

    public void Save(CalendarEvent e) => Exec("""
        INSERT INTO events (id, title, date, start_time, end_time, note)
        VALUES ($id, $title, $date, $start, $end, $note)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, date = excluded.date,
          start_time = excluded.start_time, end_time = excluded.end_time, note = excluded.note
        """, ("$id", e.Id), ("$title", e.Title), ("$date", e.Date), ("$start", e.Start), ("$end", e.End), ("$note", e.Note));

    public void Delete(string id) => Exec("DELETE FROM events WHERE id = $id", ("$id", id));

    public void Dispose() => _db.Dispose();

    private void Exec(string sql, params (string Name, object? Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
        cmd.ExecuteNonQuery();
    }

    // ---------- Parsing messages from the UI ----------

    public static bool TryParseRange(JsonElement data, out string from, out string to)
    {
        from = Str(data, "from") ?? "";
        to = Str(data, "to") ?? "";
        return IsDate(from) && IsDate(to);
    }

    /// <summary>Validates a saveEvent message. A missing id means a new event.</summary>
    public static bool TryParse(JsonElement data, out CalendarEvent ev)
    {
        ev = null!;
        var title = Str(data, "title")?.Trim() ?? "";
        var date = Str(data, "date") ?? "";
        var start = Str(data, "start");
        var end = Str(data, "end");
        var note = Str(data, "note") ?? "";
        var id = Str(data, "id");

        if (title.Length is 0 or > 200 || note.Length > 2000 || !IsDate(date)) return false;
        if (start is not null && !IsTime(start)) return false;
        if (end is not null && (start is null || !IsTime(end) || string.CompareOrdinal(end, start) <= 0)) return false;
        if (string.IsNullOrEmpty(id) || id.Length > 100) id = Guid.NewGuid().ToString();

        ev = new CalendarEvent(id, title, date, start, end, note);
        return true;
    }

    private static string? Str(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static bool IsDate(string s) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    private static bool IsTime(string s) =>
        TimeOnly.TryParseExact(s, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
}
