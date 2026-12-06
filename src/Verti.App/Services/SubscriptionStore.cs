using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>A subscription: `Price` in `Currency` (ISO code) every week, month or year, first paid on `Start`.</summary>
public sealed record Subscription(string Id, string Name, decimal Price, string Currency, string Period, DateTime Start);

/// <summary>
/// Subscriptions in %AppData%\Verti\verti.db, in the order they were added. No payment log: the next renewal is
/// computed from the first payment date and the period (Next; the page has the same rule in subscriptions.js).
/// </summary>
public sealed class SubscriptionStore : IDisposable
{
    public static readonly string[] Periods = ["week", "month", "year"];
    // Reminders from this hour on, like the water reminder.
    public const int RemindFrom = 9;

    private readonly SqliteConnection _db;

    public SubscriptionStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS subscriptions (
              id       TEXT PRIMARY KEY,
              name     TEXT NOT NULL,
              cents    INTEGER NOT NULL,
              currency TEXT NOT NULL,
              period   TEXT NOT NULL,
              start    TEXT NOT NULL, -- yyyy-MM-dd, the first payment
              reminded TEXT          -- the renewal date last reminded of
            );
            """);
    }

    public List<Subscription> All()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, name, cents, currency, period, start FROM subscriptions ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<Subscription>();
        while (r.Read())
            list.Add(new(r.GetString(0), r.GetString(1), r.GetInt64(2) / 100m, r.GetString(3), r.GetString(4), ParseDate(r.GetString(5))!.Value));
        return list;
    }

    /// <summary>Insert or update; updating keeps the row's place in the list.</summary>
    public void Save(Subscription s) => Exec("""
        INSERT INTO subscriptions (id, name, cents, currency, period, start) VALUES ($id, $name, $cents, $currency, $period, $start)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, cents = excluded.cents, currency = excluded.currency,
          period = excluded.period, start = excluded.start
        """, ("$id", s.Id), ("$name", s.Name), ("$cents", (long)(s.Price * 100)), ("$currency", s.Currency),
        ("$period", s.Period), ("$start", Day(s.Start)));

    public void Delete(string id) => Exec("DELETE FROM subscriptions WHERE id = $id", ("$id", id));

    /// <summary>The `subscriptions` message.</summary>
    public object State() => new
    {
        items = All().Select(s => new { id = s.Id, name = s.Name, price = s.Price, currency = s.Currency, period = s.Period, start = Day(s.Start) }),
    };

    /// <summary>
    /// The subscriptions renewing today or tomorrow that weren't reminded of for that renewal yet, marked as reminded
    /// now. Returns them with their renewal date; empty before RemindFrom.
    /// </summary>
    public List<(Subscription Sub, DateTime Next)> TakeDueReminders(DateTime now)
    {
        if (now.Hour < RemindFrom) return [];
        var reminded = new Dictionary<string, string?>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = "SELECT id, reminded FROM subscriptions";
            using var r = cmd.ExecuteReader();
            while (r.Read()) reminded[r.GetString(0)] = r.IsDBNull(1) ? null : r.GetString(1);
        }
        var due = new List<(Subscription, DateTime)>();
        foreach (var s in All())
        {
            var next = Next(s.Start, s.Period, now.Date);
            if ((next - now.Date).Days > 1 || reminded.GetValueOrDefault(s.Id) == Day(next)) continue;
            Exec("UPDATE subscriptions SET reminded = $day WHERE id = $id", ("$day", Day(next)), ("$id", s.Id));
            due.Add((s, next));
        }
        return due;
    }

    /// <summary>The first payment on or after `today`: the start plus whole periods (a month from the 31st is the month's last day).</summary>
    public static DateTime Next(DateTime start, string period, DateTime today)
    {
        if (start >= today) return start;
        if (period == "week") return start.AddDays(Math.Ceiling((today - start).TotalDays / 7) * 7);
        var months = period == "year" ? 12 : 1;
        // From the start each time, so the 31st comes back after a short month.
        var n = ((today.Year - start.Year) * 12 + today.Month - start.Month) / months;
        while (start.AddMonths(n * months) < today) n++;
        return start.AddMonths(n * months);
    }

    /// <summary>Validates a saveSubscription message. The UI makes the ids.</summary>
    public static bool TryParse(JsonElement data, out Subscription sub)
    {
        sub = null!;
        if (data.ValueKind != JsonValueKind.Object) return false;
        var id = Str(data, "id");
        var name = Str(data, "name").Trim();
        var currency = Str(data, "currency");
        var period = Str(data, "period");
        var start = ParseDate(Str(data, "start"));
        if (id.Length is 0 or > 100 || name.Length is 0 or > 100 || !Regex.IsMatch(currency, "^[A-Z]{3}$")
            || !Periods.Contains(period) || start is null) return false;
        if (!data.TryGetProperty("price", out var p) || p.ValueKind != JsonValueKind.Number || !p.TryGetDecimal(out var price)
            || price <= 0 || price > 10_000_000 || decimal.Round(price, 2) != price) return false;
        sub = new(id, name, price, currency, period, start.Value);
        return true;
    }

    public void Dispose() => _db.Dispose();

    private static string Day(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static DateTime? ParseDate(string s) =>
        DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
    private static string Str(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }
}
