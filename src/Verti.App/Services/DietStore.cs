using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// A food of the owner's: kcal, protein, carbs and fat per 100 g (Unit "g") or per portion (Unit "portion"); the three
/// may be unknown (null). Portion: the grams usually eaten, for a "g" food (from Open Food Facts' serving size).
/// </summary>
public sealed record Food(string Id, string Name, string Unit, double Kcal, double? Protein, double? Carbs, double? Fat, double? Portion);

/// <summary>An amount of a food eaten in a meal. Its values are worked out when saved, so editing the food leaves past days.</summary>
public sealed record DietEntry(string Id, string Date, string Meal, string Food, string Name, double Amount, string Unit, double Kcal, double? Protein, double? Carbs, double? Fat);

/// <summary>
/// The diet card's foods and what was eaten, in %AppData%\Verti\verti.db. The goal (kcal and, optionally, protein,
/// carbs and fat in grams) is in settings.json. A day runs from midnight.
/// </summary>
public sealed class DietStore : IDisposable
{
    public static readonly string[] Meals = ["breakfast", "lunch", "dinner", "snack"];
    private static readonly Regex IdPattern = new("^[A-Za-z0-9:_-]{1,64}$");
    private readonly SqliteConnection _db;

    public DietStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS foods (
              id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL,
              kcal REAL NOT NULL, protein REAL, carbs REAL, fat REAL, portion REAL,
              uses INTEGER NOT NULL DEFAULT 0 -- times eaten, for the order of the list
            );
            CREATE TABLE IF NOT EXISTS diet_entries (
              id TEXT PRIMARY KEY, date TEXT NOT NULL, meal TEXT NOT NULL, food TEXT NOT NULL, name TEXT NOT NULL,
              amount REAL NOT NULL, unit TEXT NOT NULL, kcal REAL NOT NULL, protein REAL, carbs REAL, fat REAL
            );
            CREATE INDEX IF NOT EXISTS diet_entries_date ON diet_entries (date);
            """);
    }

    /// <summary>Most eaten first, then by name.</summary>
    public List<Food> Foods() => Query("SELECT id, name, unit, kcal, protein, carbs, fat, portion FROM foods ORDER BY uses DESC, name COLLATE NOCASE", ReadFood);

    public Food? Food(string id) => Query("SELECT id, name, unit, kcal, protein, carbs, fat, portion FROM foods WHERE id = $id", ReadFood, ("$id", id)).FirstOrDefault();

    public void SaveFood(Food f) => Exec("""
        INSERT INTO foods (id, name, unit, kcal, protein, carbs, fat, portion) VALUES ($id, $name, $unit, $kcal, $p, $c, $f, $portion)
        ON CONFLICT(id) DO UPDATE SET name = $name, unit = $unit, kcal = $kcal, protein = $p, carbs = $c, fat = $f, portion = $portion
        """, ("$id", f.Id), ("$name", f.Name), ("$unit", f.Unit), ("$kcal", f.Kcal), ("$p", Db(f.Protein)), ("$c", Db(f.Carbs)), ("$f", Db(f.Fat)), ("$portion", Db(f.Portion)));

    /// <summary>Past entries keep their name and values.</summary>
    public void DeleteFood(string id) => Exec("DELETE FROM foods WHERE id = $id", ("$id", id));

    /// <summary>
    /// Inserts or updates an entry of `food`: a new one is eaten on `today`, an edited one stays on its day. Its values
    /// come from the food now. False if the food is gone, or more than 100 portions.
    /// </summary>
    public bool SaveEntry(string id, string meal, string foodId, double amount, DateTime today)
    {
        if (Food(foodId) is not { } food || (food.Unit == "portion" && amount > 100)) return false;
        var day = Query("SELECT date FROM diet_entries WHERE id = $id", r => r.GetString(0), ("$id", id)).FirstOrDefault();
        var (kcal, protein, carbs, fat) = Values(food, amount);
        Exec("""
            INSERT INTO diet_entries (id, date, meal, food, name, amount, unit, kcal, protein, carbs, fat)
            VALUES ($id, $date, $meal, $food, $name, $amount, $unit, $kcal, $p, $c, $f)
            ON CONFLICT(id) DO UPDATE SET meal = $meal, food = $food, name = $name, amount = $amount, unit = $unit,
              kcal = $kcal, protein = $p, carbs = $c, fat = $f
            """, ("$id", id), ("$date", day ?? Key(today)), ("$meal", meal), ("$food", food.Id), ("$name", food.Name), ("$amount", amount),
            ("$unit", food.Unit), ("$kcal", kcal), ("$p", Db(protein)), ("$c", Db(carbs)), ("$f", Db(fat)));
        if (day is null) Exec("UPDATE foods SET uses = uses + 1 WHERE id = $id", ("$id", food.Id));
        return true;
    }

    public void DeleteEntry(string id) => Exec("DELETE FROM diet_entries WHERE id = $id", ("$id", id));

    /// <summary>A day's entries in the order they were added.</summary>
    public List<DietEntry> Entries(DateTime day) => Query(
        "SELECT id, date, meal, food, name, amount, unit, kcal, protein, carbs, fat FROM diet_entries WHERE date = $d ORDER BY rowid",
        r => new DietEntry(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetDouble(5), r.GetString(6),
            r.GetDouble(7), Null(r, 8), Null(r, 9), Null(r, 10)), ("$d", Key(day)));

    /// <summary>The kcal eaten on each of `count` days from `from`.</summary>
    public double[] Days(DateTime from, int count)
    {
        var days = new double[count];
        foreach (var (date, kcal) in Query("SELECT date, SUM(kcal) FROM diet_entries WHERE date >= $from AND date < $to GROUP BY date",
            r => (r.GetString(0), r.GetDouble(1)), ("$from", Key(from)), ("$to", Key(from.AddDays(count)))))
            days[(DateTime.ParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture) - from.Date).Days] = Math.Round(kcal);
        return days;
    }

    /// <summary>The `diet` message: the goal, today's entries, this week's kcal from Monday, and the foods.</summary>
    public object State(AppSettings s, DateTime now)
    {
        var monday = now.Date.AddDays(-(((int)now.DayOfWeek + 6) % 7));
        return new
        {
            goal = new { kcal = s.DietKcal, protein = s.DietProtein, carbs = s.DietCarbs, fat = s.DietFat },
            date = Key(now), entries = Entries(now), weekStart = Key(monday), week = Days(monday, 7), foods = Foods(),
        };
    }

    /// <summary>What `amount` (grams of a "g" food, portions of a "portion" one) gives, to one decimal.</summary>
    public static (double Kcal, double? Protein, double? Carbs, double? Fat) Values(Food food, double amount)
    {
        var times = food.Unit == "g" ? amount / 100 : amount;
        double? Of(double? per) => per is { } v ? Math.Round(v * times, 1) : null;
        return (Math.Round(food.Kcal * times, 1), Of(food.Protein), Of(food.Carbs), Of(food.Fat));
    }

    // ---------- Checks on what the page sends ----------

    /// <summary>A saveFood message: id (the UI makes it), name 1–100, unit g or portion, kcal 0–5000, the rest optional.</summary>
    public static bool TryParseFood(JsonElement data, out Food food)
    {
        food = null!;
        if (data.ValueKind != JsonValueKind.Object || Str(data, "id") is not { } id || !IdPattern.IsMatch(id)
            || Str(data, "name")?.Trim() is not { Length: >= 1 and <= 100 } name || Str(data, "unit") is not { } unit || unit is not ("g" or "portion")
            || !Num(data, "kcal", 0, 5000, out var kcal) || kcal is null
            || !Num(data, "protein", 0, 1000, out var protein) || !Num(data, "carbs", 0, 1000, out var carbs) || !Num(data, "fat", 0, 1000, out var fat)
            || !Num(data, "portion", 1, 5000, out var portion)) return false;
        food = new(id, name, unit, kcal.Value, protein, carbs, fat, unit == "g" ? portion : null);
        return true;
    }

    /// <summary>A saveEntry message: id, meal, food id and an amount above 0, at most 5000 (grams; SaveEntry allows 100 portions).</summary>
    public static bool TryParseEntry(JsonElement data, out (string Id, string Meal, string Food, double Amount) entry)
    {
        entry = default;
        if (data.ValueKind != JsonValueKind.Object || Str(data, "id") is not { } id || !IdPattern.IsMatch(id)
            || Str(data, "meal") is not { } meal || !Meals.Contains(meal) || Str(data, "food") is not { } food || !IdPattern.IsMatch(food)
            || !Num(data, "amount", 0, 5000, out var amount) || amount is not > 0) return false;
        entry = (id, meal, food, amount.Value);
        return true;
    }

    /// <summary>A saveDietGoal message: kcal 500–10000; protein, carbs and fat 0–1000 g (0 = no goal for it).</summary>
    public static bool TryApplyGoal(JsonElement data, AppSettings s)
    {
        int? Int(string name, int min, int max) => data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number
            && v.TryGetInt32(out var i) && i >= min && i <= max ? i : null;
        if (data.ValueKind != JsonValueKind.Object || Int("kcal", 500, 10000) is not { } kcal) return false;
        (s.DietKcal, s.DietProtein, s.DietCarbs, s.DietFat) = (kcal, Int("protein", 0, 1000) ?? 0, Int("carbs", 0, 1000) ?? 0, Int("fat", 0, 1000) ?? 0);
        return true;
    }

    public void Dispose() => _db.Dispose();

    private static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>An optional number in [min, max]: absent or null gives null and true; anything else out of range gives false.</summary>
    private static bool Num(JsonElement e, string name, double min, double max, out double? value)
    {
        value = null;
        if (!e.TryGetProperty(name, out var v) || v.ValueKind == JsonValueKind.Null) return true;
        if (v.ValueKind != JsonValueKind.Number || !v.TryGetDouble(out var d) || d < min || d > max) return false;
        value = Math.Round(d, 2);
        return true;
    }

    private static string Key(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static object Db(double? v) => v is { } d ? d : DBNull.Value;
    private static double? Null(SqliteDataReader r, int i) => r.IsDBNull(i) ? null : r.GetDouble(i);

    private static Food ReadFood(SqliteDataReader r) =>
        new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetDouble(3), Null(r, 4), Null(r, 5), Null(r, 6), Null(r, 7));

    private List<T> Query<T>(string sql, Func<SqliteDataReader, T> read, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        using var r = cmd.ExecuteReader();
        var list = new List<T>();
        while (r.Read()) list.Add(read(r));
        return list;
    }

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }
}
