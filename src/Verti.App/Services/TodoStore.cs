using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// A to-do. With `Remind` (local 'yyyy-MM-ddTHH:mm') it is a reminder, repeating every `Repeat` (none, day, week, month;
/// the page moves it on when it is checked off). `Snooze` is a later time for this once. Reminders stay local: Google
/// Tasks has no time of day.
/// </summary>
public sealed record TodoItem(string Id, string Text, bool Done, string? Remind = null, string Repeat = "none", string? Snooze = null);

/// <summary>A local change waiting to go to Google Tasks.</summary>
public sealed record PendingTodo(TodoItem Todo, string? GoogleId, long Dirty, bool Deleted);

/// <summary>To-dos in %AppData%\Verti\verti.db, kept in the order they were added (rowid).</summary>
public sealed class TodoStore : IDisposable
{
    private readonly SqliteConnection _db;

    public TodoStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS todos (
              id   TEXT PRIMARY KEY,
              text TEXT NOT NULL,
              done INTEGER NOT NULL DEFAULT 0
            );
            """);
        SqliteSchema.AddSyncColumns(_db, "todos");
        SqliteSchema.AddColumn(_db, "todos", "remind", "TEXT");
        SqliteSchema.AddColumn(_db, "todos", "repeat", "TEXT NOT NULL DEFAULT 'none'");
        SqliteSchema.AddColumn(_db, "todos", "snooze", "TEXT");
        SqliteSchema.AddColumn(_db, "todos", "notified", "TEXT"); // the reminder time last notified of
    }

    public List<TodoItem> All()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, text, done, remind, repeat, snooze FROM todos WHERE deleted = 0 ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<TodoItem>();
        while (r.Read())
            list.Add(new(r.GetString(0), r.GetString(1), r.GetInt64(2) != 0, r.IsDBNull(3) ? null : r.GetString(3), r.GetString(4), r.IsDBNull(5) ? null : r.GetString(5)));
        return list;
    }

    /// <summary>A change made here. Updating in place keeps the rowid, so a to-do keeps its position.</summary>
    public void Save(TodoItem t) => Exec("""
        INSERT INTO todos (id, text, done, remind, repeat, snooze, dirty) VALUES ($id, $text, $done, $remind, $repeat, $snooze, 1)
        ON CONFLICT(id) DO UPDATE SET text = excluded.text, done = excluded.done, remind = excluded.remind,
          repeat = excluded.repeat, snooze = excluded.snooze, dirty = todos.dirty + 1
        """, ("$id", t.Id), ("$text", t.Text), ("$done", t.Done ? 1 : 0), ("$remind", (object?)t.Remind ?? DBNull.Value),
        ("$repeat", t.Repeat), ("$snooze", (object?)t.Snooze ?? DBNull.Value));

    /// <summary>
    /// The open to-dos whose reminder (or snooze) time has come and that weren't notified of for it yet, marked as
    /// notified now.
    /// </summary>
    public List<TodoItem> TakeDueReminders(DateTime now)
    {
        var due = All().Where(t => !t.Done && (t.Snooze ?? t.Remind) is { } at && string.CompareOrdinal(at, Stamp(now)) <= 0).ToList();
        var taken = new List<TodoItem>();
        foreach (var t in due)
        {
            using var cmd = _db.CreateCommand();
            cmd.CommandText = "UPDATE todos SET notified = $at WHERE id = $id AND notified IS NOT $at";
            cmd.Parameters.AddWithValue("$at", t.Snooze ?? t.Remind);
            cmd.Parameters.AddWithValue("$id", t.Id);
            if (cmd.ExecuteNonQuery() > 0) taken.Add(t);
        }
        return taken;
    }

    private static string Stamp(DateTime t) => t.ToString("yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture);
    private static bool IsStamp(string? s) =>
        s is null || DateTime.TryParseExact(s, "yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    /// <summary>A delete made here. A to-do Google has stays hidden until the delete is pushed.</summary>
    public void Delete(string id)
    {
        Exec("DELETE FROM todos WHERE id = $id AND google_id IS NULL", ("$id", id));
        Exec("UPDATE todos SET deleted = 1, dirty = dirty + 1 WHERE id = $id", ("$id", id));
    }

    public void Dispose() => _db.Dispose();

    // ---------- Sync with Google Tasks (see GoogleSync) ----------

    public List<PendingTodo> Pending(string account)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = """
            SELECT id, text, done, google_id, dirty, deleted FROM todos
            WHERE dirty > 0 AND (account IS NULL OR account = $a) ORDER BY rowid
            """;
        cmd.Parameters.AddWithValue("$a", account);
        using var r = cmd.ExecuteReader();
        var list = new List<PendingTodo>();
        while (r.Read())
            list.Add(new(new(r.GetString(0), r.GetString(1), r.GetInt64(2) != 0), r.IsDBNull(3) ? null : r.GetString(3), r.GetInt64(4), r.GetInt64(5) != 0));
        return list;
    }

    /// <summary>False when the row is gone: it was deleted here while the push was on its way.</summary>
    public bool MarkPushed(string id, string googleId, string account, long sent)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "UPDATE todos SET google_id = $g, account = $a, dirty = MAX(dirty - $sent, 0) WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$g", googleId);
        cmd.Parameters.AddWithValue("$a", account);
        cmd.Parameters.AddWithValue("$sent", sent);
        return cmd.ExecuteNonQuery() > 0;
    }

    public void Purge(string id) => Exec("DELETE FROM todos WHERE id = $id AND deleted = 1", ("$id", id));

    /// <summary>A task from Google. A local edit not yet pushed wins.</summary>
    public void ApplyRemote(string account, string googleId, string text, bool done)
    {
        string? localId = null;
        long dirty = 0;
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT id, dirty FROM todos WHERE google_id = $g";
            cmd.Parameters.AddWithValue("$g", googleId);
            using var r = cmd.ExecuteReader();
            if (r.Read()) (localId, dirty) = (r.GetString(0), r.GetInt64(1));
        }
        if (localId is null)
            Exec("INSERT INTO todos (id, text, done, google_id, account, dirty) VALUES ($id, $text, $done, $g, $a, 0)",
                ("$id", Guid.NewGuid().ToString()), ("$text", text), ("$done", done ? 1 : 0), ("$g", googleId), ("$a", account));
        else if (dirty == 0)
            // Only when something changed: an unchanged row writes nothing (every pull sees every to-do again).
            Exec("UPDATE todos SET text = $text, done = $done, account = $a WHERE id = $id AND (text IS NOT $text OR done IS NOT $done OR account IS NOT $a)",
                ("$id", localId), ("$text", text), ("$done", done ? 1 : 0), ("$a", account));
    }

    /// <summary>Deletes this account's to-dos that Google no longer has, unless edited here.</summary>
    public void RemoveMissing(string account, IReadOnlySet<string> googleIds)
    {
        var gone = new List<string>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT id, google_id FROM todos WHERE account = $a AND google_id IS NOT NULL AND dirty = 0";
            cmd.Parameters.AddWithValue("$a", account);
            using var r = cmd.ExecuteReader();
            while (r.Read()) if (!googleIds.Contains(r.GetString(1))) gone.Add(r.GetString(0));
        }
        foreach (var id in gone) Exec("DELETE FROM todos WHERE id = $id", ("$id", id));
    }

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Validates a saveTodo message. The UI makes the id.</summary>
    public static bool TryParse(JsonElement data, out TodoItem todo)
    {
        todo = null!;
        var id = data.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() ?? "" : "";
        var text = data.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString()?.Trim() ?? "" : "";
        var done = data.TryGetProperty("done", out var d) && d.ValueKind == JsonValueKind.True;
        string? Opt(string name) => data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        var (remind, snooze) = (Opt("remind"), Opt("snooze"));
        var repeat = Opt("repeat") ?? "none";
        if (id.Length is 0 or > 100 || text.Length is 0 or > 500 || !IsStamp(remind) || !IsStamp(snooze)
            || repeat is not ("none" or "day" or "week" or "month")) return false;
        todo = new TodoItem(id, text, done, remind, remind is null ? "none" : repeat, remind is null ? null : snooze);
        return true;
    }
}
