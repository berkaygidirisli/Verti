using System.Globalization;
using System.Net.Http;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// Prices in TRY for the finance card. Currencies and Turkish gold: Truncgil's free JSON (market rates, unofficial, no
/// history), its buying price: what the item is worth to the owner if he sells. Crypto: CoinGecko's free API (no key; a
/// year of daily history when an item is added, and a search to find coins). Funds have no source: TEFAS blocks
/// automated access, so the owner types their prices. Nothing about the owner is sent: the requests ask for prices only.
/// </summary>
public static class FinanceService
{
    private const string Truncgil = "https://finans.truncgil.com/today.json";
    private const string CoinGecko = "https://api.coingecko.com/api/v3/";
    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 4 << 20 };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Verti/2.0");
        return http;
    }

    /// <summary>The latest price and change (%) of each item that has a source, by item id; `Error` says which source failed.</summary>
    public static async Task<(Dictionary<string, (double Price, double? Change)> Prices, string? Error)> Fetch(IReadOnlyList<FinanceItem> items)
    {
        var prices = new Dictionary<string, (double, double?)>();
        var errors = new List<string>();
        if (items.Any(i => i.Kind is "currency" or "gold"))
        {
            try
            {
                var rates = ParseTruncgil(await Http.GetStringAsync(Truncgil));
                foreach (var i in items.Where(i => i.Kind is "currency" or "gold"))
                    if (rates.TryGetValue(i.Code, out var p)) prices[i.Id] = p;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or FormatException)
            {
                DebugLog.Write($"truncgil: {ex.Message}");
                errors.Add("Truncgil");
            }
        }
        var coins = items.Where(i => i.Kind == "crypto").ToList();
        if (coins.Count > 0)
        {
            try
            {
                var ids = string.Join(',', coins.Select(c => c.Code));
                var found = ParseCoinPrices(await Http.GetStringAsync($"{CoinGecko}simple/price?ids={ids}&vs_currencies=try&include_24hr_change=true"));
                foreach (var c in coins)
                    if (found.TryGetValue(c.Code, out var p)) prices[c.Id] = p;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
            {
                DebugLog.Write($"coingecko: {ex.Message}");
                errors.Add("CoinGecko");
            }
        }
        return (prices, errors.Count == 0 ? null : Strings.T("Can't reach {0}. Showing the last prices.", string.Join(", ", errors)));
    }

    /// <summary>A coin's daily prices in TRY for the past year, by local day; empty when CoinGecko can't be reached.</summary>
    public static async Task<List<(DateTime Day, double Price)>> CoinHistory(string id)
    {
        try { return ParseCoinHistory(await Http.GetStringAsync($"{CoinGecko}coins/{id}/market_chart?vs_currency=try&days=365&interval=daily")); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            DebugLog.Write($"coingecko history: {ex.Message}");
            return [];
        }
    }

    /// <summary>Coins whose name or symbol matches, best first (at most 10); null when CoinGecko can't be reached.</summary>
    public static async Task<List<(string Id, string Name, string Symbol)>?> SearchCoins(string query)
    {
        try { return ParseCoinSearch(await Http.GetStringAsync($"{CoinGecko}search?query={Uri.EscapeDataString(query)}")); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            DebugLog.Write($"coingecko search: {ex.Message}");
            return null;
        }
    }

    // ---------- Parsing (public for the tests) ----------

    /// <summary>Truncgil's today.json: code → (buying price, change %). Numbers are Turkish: "6.195,07", "%-0,09".</summary>
    public static Dictionary<string, (double Price, double? Change)> ParseTruncgil(string json)
    {
        var result = new Dictionary<string, (double, double?)>();
        using var doc = JsonDocument.Parse(json);
        foreach (var p in doc.RootElement.EnumerateObject())
        {
            if (p.Value.ValueKind != JsonValueKind.Object || !p.Value.TryGetProperty("Alış", out var buy) || buy.ValueKind != JsonValueKind.String) continue;
            if (TurkishNumber(buy.GetString()) is not { } price || price <= 0) continue;
            var change = p.Value.TryGetProperty("Değişim", out var c) && c.ValueKind == JsonValueKind.String ? TurkishNumber(c.GetString()?.Replace("%", "")) : null;
            result[p.Name] = (price, change);
        }
        return result;
    }

    private static double? TurkishNumber(string? s) =>
        double.TryParse((s ?? "").Trim().Replace(".", "").Replace(',', '.'), NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out var n) ? n : null;

    /// <summary>CoinGecko's simple/price: id → (price in TRY, 24-hour change %).</summary>
    public static Dictionary<string, (double Price, double? Change)> ParseCoinPrices(string json)
    {
        var result = new Dictionary<string, (double, double?)>();
        using var doc = JsonDocument.Parse(json);
        foreach (var p in doc.RootElement.EnumerateObject())
        {
            if (p.Value.ValueKind != JsonValueKind.Object || !p.Value.TryGetProperty("try", out var price) || price.ValueKind != JsonValueKind.Number) continue;
            var change = p.Value.TryGetProperty("try_24h_change", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetDouble() : (double?)null;
            result[p.Name] = (price.GetDouble(), change);
        }
        return result;
    }

    /// <summary>CoinGecko's market_chart: the last price of each local day, oldest first.</summary>
    public static List<(DateTime Day, double Price)> ParseCoinHistory(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var byDay = new SortedDictionary<DateTime, double>();
        if (doc.RootElement.TryGetProperty("prices", out var prices) && prices.ValueKind == JsonValueKind.Array)
            foreach (var point in prices.EnumerateArray())
            {
                if (point.ValueKind != JsonValueKind.Array || point.GetArrayLength() < 2 || point[0].ValueKind != JsonValueKind.Number || point[1].ValueKind != JsonValueKind.Number) continue;
                var day = DateTimeOffset.FromUnixTimeMilliseconds(point[0].GetInt64()).LocalDateTime.Date;
                byDay[day] = point[1].GetDouble(); // later points of the same day replace earlier ones
            }
        return byDay.Select(p => (p.Key, p.Value)).ToList();
    }

    /// <summary>CoinGecko's search: its coins, best match first, at most 10.</summary>
    public static List<(string Id, string Name, string Symbol)> ParseCoinSearch(string json)
    {
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("coins", out var coins) || coins.ValueKind != JsonValueKind.Array) return [];
        return coins.EnumerateArray()
            .Select(c => (Id: Text(c, "id"), Name: Text(c, "name"), Symbol: Text(c, "symbol")))
            .Where(c => c.Id.Length > 0 && c.Name.Length > 0)
            .Take(10).ToList();
    }

    private static string Text(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
}
