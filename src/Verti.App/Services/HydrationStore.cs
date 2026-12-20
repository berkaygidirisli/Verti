using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// Drinks of water in %AppData%\Verti\verti.db, one row each, at local time. A day runs from midnight to midnight.
/// The goal (target, the two quick sizes, the reminder) is in settings.json.
/// </summary>
public sealed class HydrationStore : IDisposable
{
    public static readonly int[] RemindChoices = [0, 30, 45, 60, 90, 120];
    // shortcut: reminders only between these hours; make them settings if the owner's day doesn't fit.
    public const int RemindFrom = 9, RemindUntil = 22;

    private readonly SqliteConnection _db;

    public HydrationStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS drinks (
              id INTEGER PRIMARY KEY,
              at TEXT NOT NULL, -- local time, yyyy-MM-ddTHH:mm:ss.fff (rows from before: without the .fff)
              ml INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS drinks_at ON drinks (at);
            """;
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// A drink, with its time to the millisecond: sync between devices tells drinks apart by time and size, so two
    /// equal ones logged in the same second would otherwise travel as one.
    /// </summary>
    public void Add(DateTime at, int ml) => Exec("INSERT INTO drinks (at, ml) VALUES ($at, $ml)",
        ("$at", at.ToString("yyyy-MM-ddTHH:mm:ss.fff", CultureInfo.InvariantCulture)), ("$ml", ml));

    /// <summary>
    /// Removes the last drink of `now`'s day, if there is one. The last by time, not by row: a drink that sync brought
    /// from another device is a newer row, whenever it was drunk.
    /// </summary>
    public void UndoLast(DateTime now) => Exec(
        "DELETE FROM drinks WHERE id = (SELECT id FROM drinks WHERE at >= $day ORDER BY at DESC, id DESC LIMIT 1)", ("$day", Stamp(now.Date)));

    /// <summary>The ml drunk on each of `count` days from `from` (a date).</summary>
    public int[] Days(DateTime from, int count)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT substr(at, 1, 10), SUM(ml) FROM drinks WHERE at >= $from AND at < $to GROUP BY 1";
        cmd.Parameters.AddWithValue("$from", Stamp(from.Date));
        cmd.Parameters.AddWithValue("$to", Stamp(from.Date.AddDays(count)));
        using var r = cmd.ExecuteReader();
        var days = new int[count];
        while (r.Read()) days[(Parse(r.GetString(0)) - from.Date).Days] = r.GetInt32(1);
        return days;
    }

    /// <summary>When the last drink of `now`'s day was, if any.</summary>
    public DateTime? LastDrink(DateTime now)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT MAX(at) FROM drinks WHERE at >= $day";
        cmd.Parameters.AddWithValue("$day", Stamp(now.Date));
        return cmd.ExecuteScalar() is string at ? Parse(at) : null;
    }

    /// <summary>The `hydration` message: the goal, today, and this week from Monday.</summary>
    public object State(AppSettings s, DateTime now)
    {
        var monday = now.Date.AddDays(-(((int)now.DayOfWeek + 6) % 7));
        var week = Days(monday, 7);
        var today = week[(now.Date - monday).Days];
        return new
        {
            target = s.HydrationTarget, sizes = s.HydrationSizes, remind = s.HydrationRemind,
            today, canUndo = today > 0, weekStart = monday.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), week,
        };
    }

    /// <summary>
    /// A reminder is due when one is set, it is daytime, the target isn't reached yet, and nothing was drunk (and no
    /// reminder shown) for the chosen minutes; the day's first comes that long after RemindFrom.
    /// </summary>
    public static bool ReminderDue(DateTime now, int remindMinutes, int today, int target, DateTime? lastDrink, DateTime? lastReminder)
    {
        if (remindMinutes <= 0 || now.Hour < RemindFrom || now.Hour >= RemindUntil || today >= target) return false;
        var since = new[] { now.Date.AddHours(RemindFrom), lastDrink ?? default, lastReminder ?? default }.Max();
        return now - since >= TimeSpan.FromMinutes(remindMinutes);
    }

    /// <summary>Validates a drink message: 1–5000 ml.</summary>
    public static bool TryParseDrink(JsonElement data, out int ml)
    {
        ml = 0;
        return data.ValueKind == JsonValueKind.Object && data.TryGetProperty("ml", out var m) && m.ValueKind == JsonValueKind.Number
            && m.TryGetInt32(out ml) && ml is >= 1 and <= 5000;
    }

    /// <summary>Applies a saveHydration message's valid parts to the settings; false if nothing was valid.</summary>
    public static bool TryApplyGoal(JsonElement data, AppSettings s)
    {
        if (data.ValueKind != JsonValueKind.Object) return false;
        var changed = false;
        if (data.TryGetProperty("target", out var t) && t.ValueKind == JsonValueKind.Number && t.TryGetInt32(out var target) && target is >= 100 and <= 10000)
            (s.HydrationTarget, changed) = (target, true);
        if (data.TryGetProperty("sizes", out var z) && z.ValueKind == JsonValueKind.Array && z.GetArrayLength() == 2
            && z.EnumerateArray().All(e => e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out var v) && v is >= 10 and <= 5000))
            (s.HydrationSizes, changed) = (z.EnumerateArray().Select(e => e.GetInt32()).ToList(), true);
        if (data.TryGetProperty("remind", out var r) && r.ValueKind == JsonValueKind.Number && r.TryGetInt32(out var remind) && RemindChoices.Contains(remind))
            (s.HydrationRemind, changed) = (remind, true);
        return changed;
    }

    public void Dispose() => _db.Dispose();

    private static string Stamp(DateTime t) => t.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture);
    private static DateTime Parse(string s) => DateTime.ParseExact(s,
        s.Length == 10 ? "yyyy-MM-dd" : s.Length == 19 ? "yyyy-MM-ddTHH:mm:ss" : "yyyy-MM-ddTHH:mm:ss.fff", CultureInfo.InvariantCulture);

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }
}
