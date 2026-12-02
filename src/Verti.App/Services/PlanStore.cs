using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

public sealed record Milestone(string Id, string Text, bool Done);
public sealed record Plan(string Id, string Title, List<Milestone> Milestones);

/// <summary>Plans (goals) with ordered milestones in %AppData%\Verti\verti.db. Plans keep the order they were added in.</summary>
public sealed class PlanStore : IDisposable
{
    private readonly SqliteConnection _db;

    public PlanStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS plans (
              id    TEXT PRIMARY KEY,
              title TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS milestones (
              id      TEXT PRIMARY KEY,
              plan_id TEXT NOT NULL,
              pos     INTEGER NOT NULL,
              text    TEXT NOT NULL,
              done    INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS milestones_plan ON milestones(plan_id);
            """);
    }

    public List<Plan> All()
    {
        var plans = new List<Plan>();
        var byId = new Dictionary<string, Plan>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT id, title FROM plans ORDER BY rowid";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var p = new Plan(r.GetString(0), r.GetString(1), []);
                plans.Add(p);
                byId[p.Id] = p;
            }
        }
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT plan_id, id, text, done FROM milestones ORDER BY plan_id, pos";
            using var r = cmd.ExecuteReader();
            while (r.Read())
                if (byId.TryGetValue(r.GetString(0), out var p))
                    p.Milestones.Add(new(r.GetString(1), r.GetString(2), r.GetInt64(3) != 0));
        }
        return plans;
    }

    /// <summary>Saves the whole plan: its milestones are replaced by the given list, in that order.</summary>
    public void Save(Plan p)
    {
        using var tx = _db.BeginTransaction();
        // Updating in place keeps the rowid, so a plan keeps its position.
        Exec("""
            INSERT INTO plans (id, title) VALUES ($id, $title)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title
            """, ("$id", p.Id), ("$title", p.Title));
        Exec("DELETE FROM milestones WHERE plan_id = $id", ("$id", p.Id));
        for (var i = 0; i < p.Milestones.Count; i++)
        {
            var m = p.Milestones[i];
            // A milestone id from another plan moves here rather than failing the whole save.
            Exec("""
                INSERT INTO milestones (id, plan_id, pos, text, done) VALUES ($id, $plan, $pos, $text, $done)
                ON CONFLICT(id) DO UPDATE SET plan_id = excluded.plan_id, pos = excluded.pos, text = excluded.text, done = excluded.done
                """, ("$id", m.Id), ("$plan", p.Id), ("$pos", i), ("$text", m.Text), ("$done", m.Done ? 1 : 0));
        }
        tx.Commit();
    }

    public void Delete(string id)
    {
        using var tx = _db.BeginTransaction();
        Exec("DELETE FROM milestones WHERE plan_id = $id", ("$id", id));
        Exec("DELETE FROM plans WHERE id = $id", ("$id", id));
        tx.Commit();
    }

    public void Dispose() => _db.Dispose();

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Validates a savePlan message. The UI makes the ids.</summary>
    public static bool TryParse(JsonElement data, out Plan plan)
    {
        plan = null!;
        var id = Str(data, "id");
        var title = Str(data, "title").Trim();
        if (!IsId(id) || title.Length is 0 or > 200) return false;
        if (!data.TryGetProperty("milestones", out var ms) || ms.ValueKind != JsonValueKind.Array || ms.GetArrayLength() > 100) return false;

        var list = new List<Milestone>();
        var seen = new HashSet<string>();
        foreach (var m in ms.EnumerateArray())
        {
            if (m.ValueKind != JsonValueKind.Object) return false;
            var mid = Str(m, "id");
            var text = Str(m, "text").Trim();
            if (!IsId(mid) || !seen.Add(mid) || text.Length is 0 or > 500) return false;
            list.Add(new(mid, text, m.TryGetProperty("done", out var d) && d.ValueKind == JsonValueKind.True));
        }
        plan = new Plan(id, title, list);
        return true;
    }

    private static string Str(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private static bool IsId(string s) => s.Length is > 0 and <= 100;
}
