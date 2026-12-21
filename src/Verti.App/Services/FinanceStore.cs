using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>An item the finance card follows. `Id` is kind:code; a crypto's code is its CoinGecko id, a fund's its TEFAS code.</summary>
public sealed record FinanceItem(string Id, string Kind, string Code, string Name);

/// <summary>Something the owner bought: `Amount` of an item for `Cost` TRY in all, on `Date`.</summary>
public sealed record Holding(string Id, string Item, decimal Amount, decimal Cost, DateTime Date);

/// <summary>An item's price in TRY on a day: the last one seen that day, with the change (%) its source reported.</summary>
public sealed record DayPrice(string Date, double Price, double? Change, string At);

/// <summary>
/// The finance card's items, holdings and prices in %AppData%\Verti\verti.db. One price per item and day (the last one
/// fetched), so the graphs need no other history; a crypto's past year comes from CoinGecko when it is added.
/// </summary>
public sealed partial class FinanceStore : IDisposable
{
    public static readonly string[] Kinds = ["currency", "gold", "crypto", "fund"];
    /// <summary>Truncgil's names for the gold the card offers.</summary>
    public static readonly string[] Golds = ["gram-altin", "ceyrek-altin", "yarim-altin", "tam-altin", "cumhuriyet-altini"];

    private readonly SqliteConnection _db;

    public FinanceStore(string path)
    {
        _db = new SqliteConnection($"Data Source={path}");
        _db.Open();
        Exec("""
            CREATE TABLE IF NOT EXISTS finance_items (
              id   TEXT PRIMARY KEY, -- kind:code
              kind TEXT NOT NULL,
              code TEXT NOT NULL,
              name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS finance_holdings (
              id     TEXT PRIMARY KEY,
              item   TEXT NOT NULL,
              amount TEXT NOT NULL, -- decimal, invariant
              cost   TEXT NOT NULL, -- TRY in all, invariant
              date   TEXT NOT NULL  -- yyyy-MM-dd
            );
            CREATE TABLE IF NOT EXISTS finance_prices (
              item   TEXT NOT NULL,
              date   TEXT NOT NULL, -- yyyy-MM-dd, local
              price  REAL NOT NULL,
              change REAL,          -- % against the day before, as the source reports it
              at     TEXT NOT NULL, -- when it was fetched or typed, local yyyy-MM-ddTHH:mm
              PRIMARY KEY (item, date)
            );
            """);
    }

    public List<FinanceItem> Items()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, kind, code, name FROM finance_items ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<FinanceItem>();
        while (r.Read()) list.Add(new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3)));
        return list;
    }

    /// <summary>Adds an item; one already followed stays as it is. True when it is new.</summary>
    public bool Add(FinanceItem item)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO finance_items (id, kind, code, name) VALUES ($id, $kind, $code, $name)";
        cmd.Parameters.AddWithValue("$id", item.Id);
        cmd.Parameters.AddWithValue("$kind", item.Kind);
        cmd.Parameters.AddWithValue("$code", item.Code);
        cmd.Parameters.AddWithValue("$name", item.Name);
        return cmd.ExecuteNonQuery() > 0;
    }

    /// <summary>Stops following an item, with its holdings and prices.</summary>
    public void Delete(string id) => Exec("""
        DELETE FROM finance_holdings WHERE item = $id;
        DELETE FROM finance_prices WHERE item = $id;
        DELETE FROM finance_items WHERE id = $id;
        """, ("$id", id));

    public bool Has(string id)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM finance_items WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        return (long)cmd.ExecuteScalar()! > 0;
    }

    public List<Holding> Holdings()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, item, amount, cost, date FROM finance_holdings ORDER BY date, rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<Holding>();
        while (r.Read())
            list.Add(new(r.GetString(0), r.GetString(1), decimal.Parse(r.GetString(2), CultureInfo.InvariantCulture),
                decimal.Parse(r.GetString(3), CultureInfo.InvariantCulture), ParseDate(r.GetString(4))!.Value));
        return list;
    }

    public void SaveHolding(Holding h) => Exec("""
        INSERT INTO finance_holdings (id, item, amount, cost, date) VALUES ($id, $item, $amount, $cost, $date)
        ON CONFLICT(id) DO UPDATE SET item = excluded.item, amount = excluded.amount, cost = excluded.cost, date = excluded.date
        """, ("$id", h.Id), ("$item", h.Item), ("$amount", h.Amount.ToString(CultureInfo.InvariantCulture)),
        ("$cost", h.Cost.ToString(CultureInfo.InvariantCulture)), ("$date", Day(h.Date)));

    public void DeleteHolding(string id) => Exec("DELETE FROM finance_holdings WHERE id = $id", ("$id", id));

    /// <summary>An item's price on a day; a later one the same day replaces it.</summary>
    public void SetPrice(string item, DateTime day, double price, double? change, DateTime at) => Exec("""
        INSERT OR REPLACE INTO finance_prices (item, date, price, change, at) VALUES ($item, $date, $price, $change, $at)
        """, ("$item", item), ("$date", Day(day)), ("$price", price), ("$change", (object?)change ?? DBNull.Value),
        ("$at", at.ToString("yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture)));

    /// <summary>Many days' prices of an item at once (a new coin's past year), as one write to the disk instead of one a day.</summary>
    public void SetPrices(string item, IEnumerable<(DateTime Day, double Price)> prices)
    {
        Exec("BEGIN");
        try
        {
            foreach (var (day, price) in prices) SetPrice(item, day, price, null, day);
            Exec("COMMIT");
        }
        catch
        {
            Exec("ROLLBACK");
            throw;
        }
    }

    /// <summary>A price typed in by hand (funds): its change is against the price before it.</summary>
    public void SetManualPrice(string item, DateTime day, double price, DateTime at)
    {
        var before = History(item, DateTime.MinValue, day.AddDays(-1)).LastOrDefault();
        SetPrice(item, day, price, before is null ? null : (price / before.Price - 1) * 100, at);
    }

    /// <summary>Prices from `from` to `to` (inclusive), oldest first.</summary>
    public List<DayPrice> History(string item, DateTime from, DateTime to)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT date, price, change, at FROM finance_prices WHERE item = $item AND date BETWEEN $from AND $to ORDER BY date";
        cmd.Parameters.AddWithValue("$item", item);
        cmd.Parameters.AddWithValue("$from", Day(from));
        cmd.Parameters.AddWithValue("$to", Day(to));
        using var r = cmd.ExecuteReader();
        var list = new List<DayPrice>();
        while (r.Read()) list.Add(new(r.GetString(0), r.GetDouble(1), r.IsDBNull(2) ? null : r.GetDouble(2), r.GetString(3)));
        return list;
    }

    /// <summary>What the card shows: each item with its latest price, and the holdings.</summary>
    public object State(string? error)
    {
        var latest = new Dictionary<string, DayPrice>();
        using (var cmd = _db.CreateCommand())
        {
            cmd.CommandText = """
                SELECT item, date, price, change, at FROM finance_prices p
                WHERE date = (SELECT MAX(date) FROM finance_prices WHERE item = p.item)
                """;
            using var r = cmd.ExecuteReader();
            while (r.Read()) latest[r.GetString(0)] = new(r.GetString(1), r.GetDouble(2), r.IsDBNull(3) ? null : r.GetDouble(3), r.GetString(4));
        }
        return new
        {
            items = Items().Select(i => new
            {
                i.Id, i.Kind, i.Code, i.Name,
                price = latest.GetValueOrDefault(i.Id)?.Price, change = latest.GetValueOrDefault(i.Id)?.Change,
                date = latest.GetValueOrDefault(i.Id)?.Date, at = latest.GetValueOrDefault(i.Id)?.At,
            }),
            holdings = Holdings().Select(h => new { h.Id, h.Item, h.Amount, h.Cost, date = Day(h.Date) }),
            error,
        };
    }

    // ---------- What the page may send (validated here: it is the trust boundary) ----------

    public static bool TryParseItem(JsonElement data, out FinanceItem item)
    {
        item = null!;
        if (data.ValueKind != JsonValueKind.Object) return false;
        var kind = Str(data, "kind");
        var code = Str(data, "code");
        var name = Str(data, "name").Trim();
        var valid = kind switch
        {
            "currency" => CurrencyCode().IsMatch(code) && code != "TRY",
            "gold" => Golds.Contains(code),
            "crypto" => CryptoId().IsMatch(code),
            "fund" => FundCode().IsMatch(code),
            _ => false,
        };
        if (!valid || name.Length is 0 or > 100) return false;
        item = new($"{kind}:{code}", kind, code, name);
        return true;
    }

    public static bool TryParseHolding(JsonElement data, DateTime today, out Holding holding)
    {
        holding = null!;
        if (data.ValueKind != JsonValueKind.Object) return false;
        var id = Str(data, "id");
        var item = Str(data, "item");
        var date = ParseDate(Str(data, "date"));
        if (id.Length is 0 or > 100 || item.Length is 0 or > 200 || date is null || date > today.Date) return false;
        if (!Dec(data, "amount", out var amount) || amount <= 0 || amount > 1_000_000_000_000m || decimal.Round(amount, 8) != amount) return false;
        if (!Dec(data, "cost", out var cost) || cost < 0 || cost > 10_000_000_000_000m || decimal.Round(cost, 2) != cost) return false;
        holding = new(id, item, amount, cost, date.Value);
        return true;
    }

    /// <summary>A fund's price typed in: { item, date, price }.</summary>
    public static bool TryParseManualPrice(JsonElement data, DateTime today, out string item, out DateTime day, out double price)
    {
        item = Str(data, "item");
        day = ParseDate(Str(data, "date")) ?? default;
        price = 0;
        if (!item.StartsWith("fund:", StringComparison.Ordinal) || day == default || day > today.Date) return false;
        if (!Dec(data, "price", out var p) || p <= 0 || p > 1_000_000_000m || decimal.Round(p, 6) != p) return false;
        price = (double)p;
        return true;
    }

    [GeneratedRegex("^[A-Z]{3}$")] private static partial Regex CurrencyCode();
    [GeneratedRegex("^[a-z0-9-]{1,100}$")] private static partial Regex CryptoId();
    [GeneratedRegex("^[A-Z0-9]{2,6}$")] private static partial Regex FundCode();

    private static bool Dec(JsonElement data, string name, out decimal value)
    {
        value = 0;
        return data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out value);
    }

    private static string Str(JsonElement data, string name) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private static string Day(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static DateTime? ParseDate(string s) =>
        DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    private void Exec(string sql, params (string Name, object Value)[] args)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        cmd.ExecuteNonQuery();
    }

    public void Dispose() => _db.Dispose();
}
