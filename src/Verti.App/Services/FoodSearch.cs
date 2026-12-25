using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Verti.Services;

/// <summary>A product found on Open Food Facts.</summary>
public sealed record FoodHit(string Code, string Name, string? Brand);

/// <summary>A product's values per 100 g; Portion is its serving size in grams, when known.</summary>
public sealed record FoodProduct(string Code, string Name, string? Brand, double Kcal, double? Protein, double? Carbs, double? Fat, double? Portion);

/// <summary>
/// Open Food Facts (free, open data under the ODbL, no key) for the diet card: a name search through its search service,
/// and a product's values by barcode. Only what the owner typed is sent. They allow about 10 searches a minute, so the
/// card searches when asked (Enter), not while typing.
/// </summary>
public static class FoodSearch
{
    private const string SearchUrl = "https://search.openfoodfacts.org/search";
    private const string ProductUrl = "https://world.openfoodfacts.org/api/v2/product/";
    private static readonly Regex Barcode = new(@"^\d{8,14}$");
    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 4 << 20 };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Verti/2.0"); // Open Food Facts asks apps to name themselves
        return http;
    }

    /// <summary>Up to 10 products matching a name, or the product of a barcode number; null when Open Food Facts can't be reached.</summary>
    public static async Task<List<FoodHit>?> Find(string query)
    {
        try
        {
            if (Barcode.IsMatch(query))
                return await Product(query) is { } p ? [new FoodHit(p.Code, p.Name, p.Brand)] : [];
            return ParseSearch(await Http.GetStringAsync($"{SearchUrl}?q={Uri.EscapeDataString(query)}&page_size=10&fields=code,product_name,brands"));
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            DebugLog.Write($"open food facts search: {ex.Message}");
            return null;
        }
    }

    /// <summary>A product's values; null when it isn't there or lists no calories. Throws when Open Food Facts can't be reached.</summary>
    public static async Task<FoodProduct?> Product(string code)
    {
        if (!Barcode.IsMatch(code)) return null;
        try { return ParseProduct(code, await Http.GetStringAsync($"{ProductUrl}{code}.json?fields=product_name,brands,nutriments,serving_quantity")); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound) { return null; }
    }

    // ---------- Parsing (public for the tests) ----------

    /// <summary>The search service's hits that have a name and a barcode.</summary>
    public static List<FoodHit> ParseSearch(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var hits = new List<FoodHit>();
        if (!doc.RootElement.TryGetProperty("hits", out var list) || list.ValueKind != JsonValueKind.Array) return hits;
        foreach (var h in list.EnumerateArray())
        {
            if (Text(h, "code") is not { } code || !Barcode.IsMatch(code) || Text(h, "product_name")?.Trim() is not { Length: > 0 } name) continue;
            var brand = h.TryGetProperty("brands", out var b) ? b.ValueKind switch
            {
                JsonValueKind.Array => b.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : null).FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)),
                JsonValueKind.String => b.GetString()!.Split(',')[0],
                _ => null,
            } : null;
            hits.Add(new(code, Clip(name), brand is null ? null : Clip(Regex.Replace(brand, "^[a-z]{2}:", "").Trim())));
        }
        return hits;
    }

    /// <summary>A product (API v2): kcal per 100 g (from kJ when only that is given), protein, carbs, fat and the serving size.</summary>
    public static FoodProduct? ParseProduct(string code, string json)
    {
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("product", out var p) || p.ValueKind != JsonValueKind.Object
            || Text(p, "product_name")?.Trim() is not { Length: > 0 } name || !p.TryGetProperty("nutriments", out var n)) return null;
        var kcal = Number(n, "energy-kcal_100g") ?? Number(n, "energy_100g") / 4.184;
        if (kcal is not (>= 0 and <= 5000)) return null;
        var portion = Number(p, "serving_quantity");
        var brand = Text(p, "brands")?.Split(',')[0].Trim();
        return new(code, Clip(name), string.IsNullOrEmpty(brand) ? null : Clip(brand), Math.Round(kcal.Value, 1),
            Grams(Number(n, "proteins_100g")), Grams(Number(n, "carbohydrates_100g")), Grams(Number(n, "fat_100g")),
            portion is >= 1 and <= 5000 ? Math.Round(portion.Value, 1) : null);
    }

    private static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>A number, also when written as text (Open Food Facts mixes them).</summary>
    private static double? Number(JsonElement e, string name) => !e.TryGetProperty(name, out var v) ? null : v.ValueKind switch
    {
        JsonValueKind.Number => v.GetDouble(),
        JsonValueKind.String when double.TryParse(v.GetString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) => d,
        _ => null,
    };

    private static double? Grams(double? g) => g is >= 0 and <= 100 ? Math.Round(g.Value, 1) : null;
    private static string Clip(string s) => s.Length <= 100 ? s : s[..100];
}
