using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// A custom card's recipe: a name, where its data comes from and which of Verti's views shows it. Never code.
/// `View` progress: a number a day against `Goal`, in `Unit`, added `Step` at a time; streak: a tick a day;
/// chart: a number a day in `Unit`; countdown: the days to (or since) `Date` (yyyy-MM-dd). Fields a view doesn't use
/// are 0 or empty.
/// </summary>
public sealed record CustomCard(string Id, string Name, string View, double Goal, string Unit, double Step, string Date);

/// <summary>
/// The owner's custom cards in %AppData%\Verti\verti.db, in the order they were made, and their own data: one number
/// per card and day. Rows can also come from another device (sync writes the tables directly), so every row read goes
/// through the same check as a message from the page.
/// </summary>
public sealed class CustomCardStore : IDisposable
{
    public static readonly string[] Views = ["progress", "streak", "chart", "countdown"];
    public const int MaxCards = 50;
    public const double MaxValue = 1_000_000_000;

    private readonly SqliteConnection _db;

    public CustomCardStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS custom_cards (
              id   TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              view TEXT NOT NULL,
              goal REAL NOT NULL DEFAULT 0,
              unit TEXT NOT NULL DEFAULT '',
              step REAL NOT NULL DEFAULT 0,
              date TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS custom_values (
              card  TEXT NOT NULL,
              day   TEXT NOT NULL, -- yyyy-MM-dd
              value REAL NOT NULL,
              PRIMARY KEY (card, day)
            );
            """);
    }

    public List<CustomCard> All()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, name, view, goal, unit, step, date FROM custom_cards ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<CustomCard>();
        while (r.Read() && list.Count < MaxCards)
        {
            var card = new CustomCard(Text(r, 0), Text(r, 1), Text(r, 2), Number(r, 3), Text(r, 4), Number(r, 5), Text(r, 6));
            if (Valid(card)) list.Add(card);
        }
        return list;
    }

    /// <summary>Insert or update; updating keeps the card's place. False when there are already MaxCards others.</summary>
    public bool Save(CustomCard c)
    {
        if (All().Count(x => x.Id != c.Id) >= MaxCards) return false;
        Exec("""
            INSERT INTO custom_cards (id, name, view, goal, unit, step, date) VALUES ($id, $name, $view, $goal, $unit, $step, $date)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, view = excluded.view, goal = excluded.goal, unit = excluded.unit,
              step = excluded.step, date = excluded.date
            """, ("$id", c.Id), ("$name", c.Name), ("$view", c.View), ("$goal", c.Goal), ("$unit", c.Unit), ("$step", c.Step), ("$date", c.Date));
        return true;
    }

    /// <summary>The card and its data.</summary>
    public void Delete(string id)
    {
        Exec("DELETE FROM custom_values WHERE card = $id", ("$id", id));
        Exec("DELETE FROM custom_cards WHERE id = $id", ("$id", id));
    }

    /// <summary>A card's number for a day; 0 takes the day's row away. False for a card that isn't there.</summary>
    public bool Log(string card, DateTime day, double value)
    {
        if (All().All(c => c.Id != card)) return false;
        if (value == 0) Exec("DELETE FROM custom_values WHERE card = $card AND day = $day", ("$card", card), ("$day", Day(day)));
        else Exec("INSERT INTO custom_values (card, day, value) VALUES ($card, $day, $value) ON CONFLICT(card, day) DO UPDATE SET value = excluded.value",
            ("$card", card), ("$day", Day(day)), ("$value", value));
        return true;
    }

    /// <summary>
    /// The `customCards` message: each recipe with its days (date → number) of the last DeviceSyncData.CarryDays days;
    /// the page works out totals and streaks from them.
    /// shortcut: every card's days go with every message (at most 50 × 400 small numbers); send one card's when that gets slow.
    /// </summary>
    public object State(DateTime now)
    {
        var days = new Dictionary<string, Dictionary<string, double>>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT card, day, value FROM custom_values WHERE day >= $oldest AND day <= $today";
            cmd.Parameters.AddWithValue("$oldest", DeviceSyncData.Oldest(now.Date));
            cmd.Parameters.AddWithValue("$today", Day(now));
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var (card, day, value) = (Text(r, 0), Text(r, 1), Number(r, 2));
                if (ParseDate(day) is null || !(value > 0 && value <= MaxValue)) continue;
                if (!days.TryGetValue(card, out var of)) days[card] = of = [];
                of[day] = value;
            }
        }
        return new
        {
            today = Day(now),
            items = All().Select(c => new
            {
                id = c.Id, name = c.Name, view = c.View, goal = c.Goal, unit = c.Unit, step = c.Step, date = c.Date,
                days = days.GetValueOrDefault(c.Id) ?? [],
            }),
        };
    }

    /// <summary>Validates a saveCustomCard message. The UI makes the ids. Fields the view doesn't use are dropped.</summary>
    public static bool TryParse(JsonElement data, out CustomCard card)
    {
        card = null!;
        if (data.ValueKind != JsonValueKind.Object) return false;
        var view = Str(data, "view");
        var made = new CustomCard(Str(data, "id"), Str(data, "name").Trim(), view,
            view == "progress" ? Num(data, "goal") : 0, view is "progress" or "chart" ? Str(data, "unit").Trim() : "",
            view == "progress" ? Num(data, "step") : 0, view == "countdown" ? Str(data, "date") : "");
        if (!Valid(made)) return false;
        card = made;
        return true;
    }

    /// <summary>Validates a logCustom message: { id, date, value }, a day from the last CarryDays up to `today`, a number 0–MaxValue.</summary>
    public static bool TryParseLog(JsonElement data, DateTime today, out string id, out DateTime day, out double value)
    {
        (id, day, value) = ("", default, 0);
        if (data.ValueKind != JsonValueKind.Object || ParseDate(Str(data, "date")) is not { } d) return false;
        (id, day, value) = (Str(data, "id"), d, Num(data, "value"));
        return IsId(id) && day <= today.Date && day >= today.Date.AddDays(-DeviceSyncData.CarryDays) && value is >= 0 and <= MaxValue;
    }

    public static bool IsId(string id) => Regex.IsMatch(id, "^[a-z0-9-]{1,40}$");

    private static bool Valid(CustomCard c) => IsId(c.Id) && c.Name.Length is > 0 and <= 40 && c.Name == c.Name.Trim() && c.Unit.Length <= 12
        && c.View switch
        {
            "progress" => c.Goal is > 0 and <= 1_000_000 && c.Step is > 0 and <= 1_000_000,
            "streak" or "chart" => true,
            "countdown" => ParseDate(c.Date) is not null,
            _ => false,
        };

    public void Dispose() => _db.Dispose();

    private static string Day(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static DateTime? ParseDate(string s) =>
        DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
    private static string Str(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    /// <summary>A finite number, or NaN (which fails every range check).</summary>
    private static double Num(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var n) && double.IsFinite(n) ? n : double.NaN;
    // Sync can leave any type in a column: read without throwing.
    private static string Text(SqliteDataReader r, int i) => r.GetValue(i) as string ?? "";
    private static double Number(SqliteDataReader r, int i) => r.GetValue(i) switch { double d when double.IsFinite(d) => d, long l => l, _ => 0 };

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }
}
