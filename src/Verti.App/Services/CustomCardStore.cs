using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>
/// A custom card's recipe: a name, where its data comes from and which of Verti's views shows it. Never code.
/// `View` progress: a number a day against `Goal`, in `Unit`, added `Step` at a time; streak: a tick a day;
/// chart: a number a day in `Unit`; countdown: the days to (or since) `Date` (yyyy-MM-dd). Fields a view doesn't use
/// are 0 or empty. terminal: the output of `Command`, a command line the owner typed or allowed, run again `Every`
/// seconds after it ends (0: once, kept running), shown as a log or as a picture that shrinks to fit (`Fit`), on a
/// card of up to `Cols` × `Blocks`. A command only runs once the owner allowed it on this PC (CustomCardStore.Allow).
/// animation: one of Verti's own braille animations (CustomCardStore.Animations), named in `Fit`, drawn by the page
/// on a card of up to `Cols` × `Blocks`; nothing runs for it.
/// app is the one kind that is code: a card the assistant built, `Code` (a JavaScript module) and `Style` (CSS). It
/// never runs in Verti's page: the host serves the two as files (CardBox) and the page shows them in a sandboxed
/// frame, on a card of up to `Cols` × `Blocks`.
/// </summary>
public sealed record CustomCard(string Id, string Name, string View, double Goal, string Unit, double Step, string Date,
    string Command = "", int Every = 0, string Fit = "", int Cols = 0, int Blocks = 0, string Code = "", string Style = "");

/// <summary>
/// The owner's custom cards in %AppData%\Verti\verti.db, in the order they were made, and their own data: one number
/// per card and day. Rows can also come from another device (sync writes the tables directly), so every row read goes
/// through the same check as a message from the page.
/// </summary>
public sealed class CustomCardStore : IDisposable
{
    public static readonly string[] Views = ["progress", "streak", "chart", "countdown", "terminal", "animation", "app"];
    /// <summary>The braille animations the page can draw (js/braille.js, in its order).</summary>
    public static readonly string[] Animations = ["braille", "orbit", "breathe", "snake", "fillsweep", "diagswipe", "scan", "pulse", "cascade",
        "columns", "scanline", "checkerboard", "rain", "sparkle", "waverows", "helix", "braillewave", "dna"];
    public const int MaxCommand = 2000;
    public const int MaxCards = 50;
    public const int MaxCode = 200_000;
    public const int MaxStyle = 50_000;
    /// <summary>What a built card may keep for itself (JSON text).</summary>
    public const int MaxData = 100_000;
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
            -- What a built card (view app) keeps for itself: JSON text. shortcut: not carried between devices yet.
            CREATE TABLE IF NOT EXISTS custom_data (
              card TEXT PRIMARY KEY,
              data TEXT NOT NULL
            );
            """);
        // The command card's columns. `allowed` is the command line the owner allowed on this PC: it is not carried
        // to other devices, and a command that differs from it doesn't run. They may be NULL: a device with an older Verti
        // sends rows without them.
        foreach (var (column, definition) in new[] { ("command", "TEXT DEFAULT ''"), ("every", "INTEGER DEFAULT 0"), ("fit", "TEXT DEFAULT ''"),
                     ("cols", "INTEGER DEFAULT 0"), ("blocks", "INTEGER DEFAULT 0"), ("allowed", "TEXT DEFAULT ''"),
                     ("code", "TEXT DEFAULT ''"), ("style", "TEXT DEFAULT ''") })
            SqliteSchema.AddColumn(_db, "custom_cards", column, definition);
    }

    public List<CustomCard> All()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id, name, view, goal, unit, step, date, command, every, fit, cols, blocks, code, style FROM custom_cards ORDER BY rowid";
        using var r = cmd.ExecuteReader();
        var list = new List<CustomCard>();
        while (r.Read() && list.Count < MaxCards)
        {
            var card = new CustomCard(Text(r, 0), Text(r, 1), Text(r, 2), Number(r, 3), Text(r, 4), Number(r, 5), Text(r, 6),
                Text(r, 7), Whole(r, 8), Text(r, 9), Whole(r, 10), Whole(r, 11), Text(r, 12), Text(r, 13));
            if (Valid(card)) list.Add(card);
        }
        return list;
    }

    /// <summary>Insert or update; updating keeps the card's place. False when there are already MaxCards others.</summary>
    public bool Save(CustomCard c)
    {
        if (All().Count(x => x.Id != c.Id) >= MaxCards) return false;
        Exec("""
            INSERT INTO custom_cards (id, name, view, goal, unit, step, date, command, every, fit, cols, blocks, code, style)
            VALUES ($id, $name, $view, $goal, $unit, $step, $date, $command, $every, $fit, $cols, $blocks, $code, $style)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, view = excluded.view, goal = excluded.goal, unit = excluded.unit,
              step = excluded.step, date = excluded.date, command = excluded.command, every = excluded.every, fit = excluded.fit,
              cols = excluded.cols, blocks = excluded.blocks, code = excluded.code, style = excluded.style
            """, ("$id", c.Id), ("$name", c.Name), ("$view", c.View), ("$goal", c.Goal), ("$unit", c.Unit), ("$step", c.Step), ("$date", c.Date),
            ("$command", c.Command), ("$every", c.Every), ("$fit", c.Fit), ("$cols", c.Cols), ("$blocks", c.Blocks), ("$code", c.Code), ("$style", c.Style));
        return true;
    }

    /// <summary>
    /// The owner said yes to this exact command line for this card, on this PC. False when the card's command is
    /// another one by now (changed here or by another device while the question was open): that one isn't allowed.
    /// </summary>
    public bool Allow(string id, string command)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "UPDATE custom_cards SET allowed = $command WHERE id = $id AND view = 'terminal' AND command = $command";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$command", command);
        return cmd.ExecuteNonQuery() == 1;
    }

    /// <summary>The command cards whose command, as it is now, the owner allowed on this PC.</summary>
    public List<CustomCard> Allowed()
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT id FROM custom_cards WHERE view = 'terminal' AND command <> '' AND allowed = command";
        using var r = cmd.ExecuteReader();
        var ids = new HashSet<string>();
        while (r.Read()) ids.Add(Text(r, 0));
        return All().Where(c => c.View == "terminal" && ids.Contains(c.Id)).ToList();
    }

    /// <summary>The card and its data.</summary>
    public void Delete(string id)
    {
        Exec("DELETE FROM custom_values WHERE card = $id", ("$id", id));
        Exec("DELETE FROM custom_data WHERE card = $id", ("$id", id));
        Exec("DELETE FROM custom_cards WHERE id = $id", ("$id", id));
    }

    /// <summary>
    /// A built card keeps its own data: `json`, JSON text of up to MaxData characters. False for anything else, or
    /// for a card that isn't a built one. The card's code wrote this, so it is only ever stored and handed back to
    /// that card.
    /// </summary>
    public bool SaveData(string card, string json)
    {
        if (json.Length > MaxData || All().All(c => c.Id != card || c.View != "app")) return false;
        try { using var _ = JsonDocument.Parse(json); }
        catch (JsonException) { return false; }
        Exec("INSERT INTO custom_data (card, data) VALUES ($card, $data) ON CONFLICT(card) DO UPDATE SET data = excluded.data", ("$card", card), ("$data", json));
        return true;
    }

    /// <summary>A built card's kept data as JSON, or null.</summary>
    private JsonElement? Data(string card)
    {
        using var cmd = _db.CreateCommand();
        cmd.CommandText = "SELECT data FROM custom_data WHERE card = $card";
        cmd.Parameters.AddWithValue("$card", card);
        if (cmd.ExecuteScalar() is not string text || text.Length > MaxData) return null;
        try { using var doc = JsonDocument.Parse(text); return doc.RootElement.Clone(); }
        catch (JsonException) { return null; }
    }

    /// <summary>What a card's code is known by: it changes when the code or style does, so the page starts the card afresh.</summary>
    public static string Version(CustomCard c) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(c.Code + "\0" + c.Style)))[..12].ToLowerInvariant();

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
        var allowed = Allowed().Select(c => c.Id).ToHashSet();
        return new
        {
            items = All().Select(c => new
            {
                id = c.Id, name = c.Name, view = c.View, goal = c.Goal, unit = c.Unit, step = c.Step, date = c.Date,
                command = c.Command, every = c.Every, fit = c.Fit, cols = c.Cols, blocks = c.Blocks, allowed = allowed.Contains(c.Id),
                days = days.GetValueOrDefault(c.Id) ?? [],
                // A built card: never its code (the page doesn't run it; CardBox serves it to the card's frame).
                version = c.View == "app" ? Version(c) : null,
                data = c.View == "app" ? Data(c.Id) : null,
            }),
        };
    }

    /// <summary>
    /// Validates a saveCustomCard message. The UI makes the ids. Fields the view doesn't use are dropped. A built card
    /// saved without `code` (renamed or resized in the form) keeps the code and style of `old`, the card as it is.
    /// </summary>
    public static bool TryParse(JsonElement data, out CustomCard card, CustomCard? old = null)
    {
        card = null!;
        if (data.ValueKind != JsonValueKind.Object) return false;
        var view = Str(data, "view");
        var made = new CustomCard(Str(data, "id"), Str(data, "name").Trim(), view,
            view == "progress" ? Num(data, "goal") : 0, view is "progress" or "chart" ? Str(data, "unit").Trim() : "",
            view == "progress" ? Num(data, "step") : 0, view == "countdown" ? Str(data, "date") : "");
        if (view == "terminal")
            made = made with { Command = Str(data, "command").Trim(), Every = Int(data, "every"), Fit = Str(data, "fit"), Cols = Int(data, "cols"), Blocks = Int(data, "blocks") };
        if (view == "animation")
            made = made with { Fit = Str(data, "fit"), Cols = Int(data, "cols"), Blocks = Int(data, "blocks") };
        if (view == "app")
        {
            var kept = old?.View == "app" && !data.TryGetProperty("code", out _);
            made = made with { Cols = Int(data, "cols"), Blocks = Int(data, "blocks"), Code = kept ? old!.Code : Str(data, "code"), Style = kept ? old!.Style : Str(data, "style") };
        }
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

    /// <summary>The id the page's preview of a card not saved yet runs under (CardBox serves the draft there).</summary>
    public const string DraftId = "preview";

    /// <summary>
    /// Validates a previewCard message: { code, style } of a card the assistant wrote, shown to the owner before it
    /// is saved. The same limits as a saved one.
    /// </summary>
    public static CustomCard? ParseDraft(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object) return null;
        var draft = new CustomCard(DraftId, "Preview", "app", 0, "", 0, "", Cols: 1, Blocks: 1, Code: Str(data, "code"), Style: Str(data, "style"));
        return Valid(draft) ? draft : null;
    }

    private static bool Valid(CustomCard c) => IsId(c.Id) && c.Name.Length is > 0 and <= 40 && c.Name == c.Name.Trim() && c.Unit.Length <= 12
        && c.View switch
        {
            "progress" => c.Goal is > 0 and <= 1_000_000 && c.Step is > 0 and <= 1_000_000,
            "streak" or "chart" => true,
            "countdown" => ParseDate(c.Date) is not null,
            // One line, so that what the owner reads when asked is all there is; no control characters.
            "terminal" => c.Command.Length is > 0 and <= MaxCommand && c.Command == c.Command.Trim() && !c.Command.Any(char.IsControl)
                && c.Every is 0 or (>= 2 and <= 86_400) && c.Fit is "log" or "art" && c.Cols is >= 1 and <= 4 && c.Blocks is >= 1 and <= 4,
            "animation" => Animations.Contains(c.Fit) && c.Cols is >= 1 and <= 4 && c.Blocks is >= 1 and <= 4,
            "app" => c.Code.Length is > 0 and <= MaxCode && c.Style.Length <= MaxStyle && c.Cols is >= 1 and <= 4 && c.Blocks is >= 1 and <= 4,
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
    /// <summary>A whole number, or -1 (which fails every range check).</summary>
    private static int Int(JsonElement data, string name) =>
        data.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : -1;
    private static int Whole(SqliteDataReader r, int i) => r.GetValue(i) is long l and >= 0 and <= int.MaxValue ? (int)l : -1;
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
