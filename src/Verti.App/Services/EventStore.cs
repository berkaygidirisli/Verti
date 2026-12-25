using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>A local calendar event. Date is yyyy-MM-dd, times are HH:mm local time; no Start = all day. `Early`: days before it to remind of it too, at EarlyFrom (1, 2, 7, 14, 30; local only, not synced).</summary>
public sealed record CalendarEvent(string Id, string Title, string Date, string? Start, string? End, string Note, int[]? Early = null);

/// <summary>A local change waiting to go to Google.</summary>
public sealed record PendingEvent(CalendarEvent Event, string? GoogleId, long Dirty, bool Deleted);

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
        SqliteSchema.AddSyncColumns(_db, "events");
        SqliteSchema.AddColumn(_db, "events", "notified", "TEXT"); // the reminders shown for the current date and start, | between
        SqliteSchema.AddColumn(_db, "events", "early", "TEXT");    // days before to remind too, e.g. "1,7"
    }

    public List<CalendarEvent> Range(string from, string to)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            SELECT id, title, date, start_time, end_time, note, early FROM events
            WHERE date BETWEEN $from AND $to AND deleted = 0 ORDER BY date, start_time
            """;
        cmd.Parameters.AddWithValue("$from", from);
        cmd.Parameters.AddWithValue("$to", to);
        using var r = cmd.ExecuteReader();
        var list = new List<CalendarEvent>();
        while (r.Read()) list.Add(Read(r) with { Early = r.IsDBNull(6) ? null : r.GetString(6).Split(',').Select(int.Parse).ToArray() });
        return list;
    }

    /// <summary>
    /// A change made here, in the UI. Only a change Google would see (title, day, times, note) queues the event for
    /// Google: the early reminders are local, and a save that changes nothing must not rewrite Google's event.
    /// </summary>
    public void Save(CalendarEvent e) => Exec("""
        INSERT INTO events (id, title, date, start_time, end_time, note, early, dirty)
        VALUES ($id, $title, $date, $start, $end, $note, $early, 1)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, date = excluded.date,
          start_time = excluded.start_time, end_time = excluded.end_time, note = excluded.note, early = excluded.early,
          dirty = events.dirty + (events.title IS NOT excluded.title OR events.date IS NOT excluded.date
            OR events.start_time IS NOT excluded.start_time OR events.end_time IS NOT excluded.end_time
            OR events.note IS NOT excluded.note)
        """, ("$id", e.Id), ("$title", e.Title), ("$date", e.Date), ("$start", e.Start), ("$end", e.End), ("$note", e.Note),
        ("$early", e.Early is { Length: > 0 } early ? string.Join(",", early) : null));

    /// <summary>A delete made here. An event Google has stays hidden until the delete is pushed.</summary>
    public void Delete(string id)
    {
        Exec("DELETE FROM events WHERE id = $id AND google_id IS NULL", ("$id", id));
        Exec("UPDATE events SET deleted = 1, dirty = dirty + 1 WHERE id = $id", ("$id", id));
    }

    public void Dispose() => _db.Dispose();

    public static readonly int[] RemindChoices = [0, 5, 10, 15, 30, 60];
    public static readonly int[] EarlyChoices = [1, 2, 7, 14, 30];
    // All-day events, and early reminders, show from this hour on their day.
    public const int EarlyFrom = 9;

    /// <summary>
    /// The reminders to show now, each marked as shown: (event, days before it; 0 = the event itself). A timed event from
    /// `minutes` before its start until it starts (none when `minutes` is 0); an all-day one on its day from EarlyFrom;
    /// each early one on its day from EarlyFrom. Each once per date and start, so a moved event is reminded of again.
    /// </summary>
    public List<(CalendarEvent Event, int DaysBefore)> TakeDueReminders(DateTime now, int minutes)
    {
        var today = Day(now);
        var due = new List<(CalendarEvent, int)>();
        foreach (var e in Range(today, Day(now.AddDays(EarlyChoices.Max()))))
        {
            var date = DateTime.ParseExact(e.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            var start = e.Start is null ? (DateTime?)null : DateTime.ParseExact($"{e.Date}T{e.Start}", "yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture);
            var times = (e.Early ?? []).Where(d => date.AddDays(-d) == now.Date && now.Hour >= EarlyFrom).ToList();
            if (minutes > 0 && (start is { } s ? now >= s.AddMinutes(-minutes) && now < s : e.Date == today && now.Hour >= EarlyFrom))
                times.Add(0);
            if (times.Count == 0) continue;

            var at = $"{e.Date}T{e.Start ?? "all-day"}";
            var shown = Notified(e.Id).Split('|').Where(k => k.StartsWith(at, StringComparison.Ordinal)).ToList();
            var before = due.Count;
            foreach (var d in times.Where(d => !shown.Contains($"{at}-{d}")))
            {
                shown.Add($"{at}-{d}");
                due.Add((e, d));
            }
            if (due.Count > before)
                Exec("UPDATE events SET notified = $n WHERE id = $id", ("$n", string.Join("|", shown)), ("$id", e.Id));
        }
        return due;
    }

    private string Notified(string id)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT notified FROM events WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        return cmd.ExecuteScalar() as string ?? "";
    }

    private static string Day(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // ---------- Sync with Google (see GoogleSync) ----------

    /// <summary>Local changes for this account, or not yet tied to any account.</summary>
    public List<PendingEvent> Pending(string account)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            SELECT id, title, date, start_time, end_time, note, google_id, dirty, deleted FROM events
            WHERE dirty > 0 AND (account IS NULL OR account = $a)
            """;
        cmd.Parameters.AddWithValue("$a", account);
        using var r = cmd.ExecuteReader();
        var list = new List<PendingEvent>();
        while (r.Read()) list.Add(new(Read(r), r.IsDBNull(6) ? null : r.GetString(6), r.GetInt64(7), r.GetInt64(8) != 0));
        return list;
    }

    /// <summary>Pushed: takes off the edits that were sent, so an edit made during the push still goes next time.
    /// False when the row is gone: it was deleted here while the push was on its way.</summary>
    public bool MarkPushed(string id, string googleId, string account, long sent)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "UPDATE events SET google_id = $g, account = $a, dirty = MAX(dirty - $sent, 0) WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$g", googleId);
        cmd.Parameters.AddWithValue("$a", account);
        cmd.Parameters.AddWithValue("$sent", sent);
        return cmd.ExecuteNonQuery() > 0;
    }

    /// <summary>Google has the delete (or never had the event): drop it for good.</summary>
    public void Purge(string id) => Exec("DELETE FROM events WHERE id = $id AND deleted = 1", ("$id", id));

    /// <summary>An event from Google. A local edit not yet pushed wins.</summary>
    public void ApplyRemote(string account, string googleId, string title, string date, string? start, string? end, string note)
    {
        var (localId, dirty) = FindByGoogleId(googleId);
        if (localId is not null)
        {
            if (dirty > 0) return;
            // Only when something changed: an unchanged row writes nothing (every pull sees every event again).
            Exec("""
                UPDATE events SET title = $title, date = $date, start_time = $start, end_time = $end, note = $note, account = $a
                WHERE id = $id AND (title IS NOT $title OR date IS NOT $date OR start_time IS NOT $start
                  OR end_time IS NOT $end OR note IS NOT $note OR account IS NOT $a)
                """, ("$id", localId), ("$title", title), ("$date", date), ("$start", start), ("$end", end), ("$note", note), ("$a", account));
            return;
        }
        Exec("""
            INSERT INTO events (id, title, date, start_time, end_time, note, google_id, account, dirty)
            VALUES ($id, $title, $date, $start, $end, $note, $g, $a, 0)
            """, ("$id", Guid.NewGuid().ToString()), ("$title", title), ("$date", date), ("$start", start), ("$end", end),
            ("$note", note), ("$g", googleId), ("$a", account));
    }

    /// <summary>Deletes events of this account in [from, to] that Google no longer lists (deleted there), unless edited here.</summary>
    public void RemoveMissing(string account, string from, string to, IReadOnlySet<string> googleIds)
    {
        var gone = new List<string>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = """
                SELECT id, google_id FROM events
                WHERE account = $a AND google_id IS NOT NULL AND dirty = 0 AND date BETWEEN $from AND $to
                """;
            cmd.Parameters.AddWithValue("$a", account);
            cmd.Parameters.AddWithValue("$from", from);
            cmd.Parameters.AddWithValue("$to", to);
            using var r = cmd.ExecuteReader();
            while (r.Read()) if (!googleIds.Contains(r.GetString(1))) gone.Add(r.GetString(0));
        }
        foreach (var id in gone) Exec("DELETE FROM events WHERE id = $id", ("$id", id));
    }

    private (string? Id, long Dirty) FindByGoogleId(string googleId)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, dirty FROM events WHERE google_id = $g";
        cmd.Parameters.AddWithValue("$g", googleId);
        using var r = cmd.ExecuteReader();
        return r.Read() ? (r.GetString(0), r.GetInt64(1)) : (null, 0);
    }

    private static CalendarEvent Read(SqliteDataReader r) => new(r.GetString(0), r.GetString(1), r.GetString(2),
        r.IsDBNull(3) ? null : r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4), r.GetString(5));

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
        int[]? early = null;
        if (data.TryGetProperty("early", out var ea) && ea.ValueKind == JsonValueKind.Array)
        {
            if (!ea.EnumerateArray().All(d => d.ValueKind == JsonValueKind.Number && d.TryGetInt32(out var n) && EarlyChoices.Contains(n))) return false;
            early = ea.EnumerateArray().Select(d => d.GetInt32()).Distinct().Order().ToArray();
        }

        ev = new CalendarEvent(id, title, date, start, end, note, early);
        return true;
    }

    private static string? Str(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static bool IsDate(string s) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    private static bool IsTime(string s) =>
        TimeOnly.TryParseExact(s, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
}
