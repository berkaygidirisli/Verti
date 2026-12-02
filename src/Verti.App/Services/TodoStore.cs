using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

public sealed record TodoItem(string Id, string Text, bool Done);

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
    }

    public List<TodoItem> All()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, text, done FROM todos ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<TodoItem>();
        while (r.Read()) list.Add(new(r.GetString(0), r.GetString(1), r.GetInt64(2) != 0));
        return list;
    }

    // Updating in place keeps the rowid, so a to-do keeps its position.
    public void Save(TodoItem t) => Exec("""
        INSERT INTO todos (id, text, done) VALUES ($id, $text, $done)
        ON CONFLICT(id) DO UPDATE SET text = excluded.text, done = excluded.done
        """, ("$id", t.Id), ("$text", t.Text), ("$done", t.Done ? 1 : 0));

    public void Delete(string id) => Exec("DELETE FROM todos WHERE id = $id", ("$id", id));

    public void Dispose() => _db.Dispose();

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
        if (id.Length is 0 or > 100 || text.Length is 0 or > 500) return false;
        todo = new TodoItem(id, text, done);
        return true;
    }
}
