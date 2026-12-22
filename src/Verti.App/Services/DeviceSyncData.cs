using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

namespace Verti.Services;

/// <summary>One synced record: when it last changed (ms since 1970, UTC) and its value; `D` null = deleted.</summary>
public sealed record SyncEntry(long At, JsonNode? D);

/// <summary>
/// What carries between devices, and the merge (Services/DeviceSync.cs moves the files). Every device keeps an index of
/// all records (key → when it changed, value) and publishes it as its own file; nobody writes another device's file, so
/// two devices syncing at once can't lose each other's changes. Per record the newest change wins (last writer wins),
/// a deletion being a change too. Keys: `settings/&lt;name&gt;` and `&lt;table&gt;/&lt;row key&gt;`.
/// Layouts, monitors, folders, hotkeys, size, the AI model file, passwords and tokens stay on each device.
/// Events and to-dos aren't here: they already go through Google Calendar and Tasks.
/// </summary>
public static class DeviceSyncData
{
    /// <summary>
    /// A synced table of verti.db: the row key columns, the synced columns, and which rows carry. `Day` names the
    /// column with the row's day (text that starts yyyy-MM-dd) in tables that get new rows every day.
    /// </summary>
    public sealed record Table(string Name, string[] Keys, string[] Columns, string? Where = null, bool Unique = true, string? Day = null);

    /// <summary>
    /// Daily rows (drinks, diet entries, prices) carry for this many days, then stay on the devices that have them:
    /// nothing is deleted, they are only no longer read, compared and uploaded on every sync, which would otherwise
    /// grow by about 10,000 records a year. A little over a year, so the finance card's Year graph is whole on a
    /// device that joins.
    /// </summary>
    public const int CarryDays = 400;

    /// <summary>The first day that still carries, as the tables write days.</summary>
    public static string Oldest(DateTime today) => today.AddDays(-CarryDays).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    public static readonly Table[] Tables =
    [
        new("plans", ["id"], ["title"]),
        new("milestones", ["id"], ["plan_id", "pos", "text", "done"]),
        new("subscriptions", ["id"], ["name", "cents", "currency", "period", "start"]),
        new("drinks", ["at", "ml"], [], Unique: false, Day: "at"),
        new("foods", ["id"], ["name", "unit", "kcal", "protein", "carbs", "fat", "portion"]),
        new("diet_entries", ["id"], ["date", "meal", "food", "name", "amount", "unit", "kcal", "protein", "carbs", "fat"], Day: "date"),
        new("custom_cards", ["id"], ["name", "view", "goal", "unit", "step", "date", "command", "every", "fit", "cols", "blocks", "code", "style"]),
        new("custom_values", ["card", "day"], ["value"], Day: "day"),
        new("finance_items", ["id"], ["kind", "code", "name"]),
        new("finance_holdings", ["id"], ["item", "amount", "cost", "date"]),
        // Past days, which every device would fetch alike, fill the graphs of a device that was off; today's price
        // keeps changing, so each device fetches its own. Funds' prices are typed, so they carry at once.
        new("finance_prices", ["item", "date"], ["price", "change", "at"], "date < $today OR item LIKE 'fund:%'", Day: "date"),
    ];

    /// <summary>The settings that carry, with a check for a value coming from another device.</summary>
    private static readonly Dictionary<string, Func<AppSettings, JsonNode?, bool>> SettingRules = new()
    {
        [nameof(AppSettings.Language)] = (_, v) => Str(v) is "en" or "tr",
        [nameof(AppSettings.Theme)] = (s, v) => Str(v) is { } id && (id is "cream" or "ember" or "vice" || s.CustomThemes.Any(c => c.Id == id)),
        [nameof(AppSettings.CustomThemes)] = (_, v) => v is JsonArray a && a.Count <= 50,
        [nameof(AppSettings.EmberAtNight)] = Bool,
        [nameof(AppSettings.FollowReducedMotion)] = Bool,
        [nameof(AppSettings.PauseWhenFullscreen)] = Bool,
        [nameof(AppSettings.Animations)] = Bool,
        [nameof(AppSettings.UserName)] = (_, v) => Str(v) is { Length: <= 100 },
        [nameof(AppSettings.HeadingFont)] = Font,
        [nameof(AppSettings.TextFont)] = Font,
        [nameof(AppSettings.ClockFont)] = Font,
        [nameof(AppSettings.DateFont)] = Font,
        [nameof(AppSettings.Clock24)] = Bool,
        [nameof(AppSettings.DateFormat)] = (_, v) => Str(v) is "long" or "medium" or "short",
        [nameof(AppSettings.BackgroundTransparency)] = (_, v) => Int(v) is >= 0 and <= 100,
        [nameof(AppSettings.CardTransparency)] = (_, v) => Int(v) is >= 0 and <= 100,
        [nameof(AppSettings.EventRemind)] = (_, v) => Int(v) is { } m && EventStore.RemindChoices.Contains(m),
        [nameof(AppSettings.BirthDate)] = (_, v) => Str(v) is { } d && (d == "" || SettingsStore.IsBirthDate(d)),
        [nameof(AppSettings.Place)] = (_, v) => v is null || (v is JsonObject o && Num(o["lat"]) is >= -90 and <= 90 && Num(o["lon"]) is >= -180 and <= 180
            && Str(o["name"]) is { Length: > 0 and <= 100 }),
        [nameof(AppSettings.UseLocation)] = Bool,
        [nameof(AppSettings.ServerAddress)] = (_, v) => Str(v) is { Length: <= 200 },
        [nameof(AppSettings.HydrationTarget)] = (_, v) => Int(v) is >= 100 and <= 10000,
        [nameof(AppSettings.HydrationSizes)] = (_, v) => v is JsonArray a && a.Count == 2 && a.All(e => Int(e) is >= 10 and <= 5000),
        [nameof(AppSettings.HydrationRemind)] = (_, v) => Int(v) is { } m && HydrationStore.RemindChoices.Contains(m),
        [nameof(AppSettings.DietKcal)] = (_, v) => Int(v) is >= 500 and <= 10000,
        [nameof(AppSettings.DietProtein)] = Grams,
        [nameof(AppSettings.DietCarbs)] = Grams,
        [nameof(AppSettings.DietFat)] = Grams,
        [nameof(AppSettings.AssistantSpeech)] = (_, v) => Str(v) is "auto" or "en" or "tr",
        [nameof(AppSettings.AssistantVoice)] = Bool,
        [nameof(AppSettings.AssistantVoiceEngine)] = (_, v) => Str(v) is "piper" or "windows",
        [nameof(AppSettings.AssistantVoiceTr)] = (_, v) => Str(v) is "fahrettin" or "fettah" or "dfki",
        [nameof(AppSettings.AssistantVoiceEn)] = (_, v) => Str(v) is "ryan" or "amy" or "lessac" or "alba",
        [nameof(AppSettings.AssistantClaudeModel)] = (_, v) => Str(v) is { } m && System.Text.RegularExpressions.Regex.IsMatch(m, "^[a-z0-9.-]{1,100}$"),
    };

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    /// <summary>All records on this device now.</summary>
    public static Dictionary<string, JsonNode> Collect(SqliteConnection db, AppSettings settings, DateTime today)
    {
        var all = new Dictionary<string, JsonNode>();
        foreach (var name in SettingRules.Keys)
        {
            var value = JsonSerializer.SerializeToNode(typeof(AppSettings).GetProperty(name)!.GetValue(settings), Web);
            all["settings/" + name] = new JsonObject { ["v"] = value };
        }
        foreach (var table in Tables)
        {
            if (!Exists(db, table.Name)) continue;
            using var cmd = db.CreateCommand();
            var where = new[] { table.Where, table.Day is { } day ? $"{day} >= $oldest" : null }.Where(w => w is not null).Select(w => $"({w})").ToList();
            cmd.CommandText = $"SELECT {string.Join(", ", table.Keys.Concat(table.Columns))} FROM {table.Name}"
                + (where.Count > 0 ? " WHERE " + string.Join(" AND ", where) : "") + " ORDER BY rowid";
            cmd.Parameters.AddWithValue("$today", today.ToString("yyyy-MM-dd"));
            cmd.Parameters.AddWithValue("$oldest", Oldest(today));
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var key = string.Join("|", table.Keys.Select((_, i) => Convert.ToString(r.GetValue(i), System.Globalization.CultureInfo.InvariantCulture)));
                var row = new JsonObject();
                for (var i = 0; i < table.Columns.Length; i++) row[table.Columns[i]] = Node(r.GetValue(table.Keys.Length + i));
                all[$"{table.Name}/{key}"] = row;
            }
        }
        return all;
    }

    /// <summary>Whether a record is a daily row from before `oldest` (see <see cref="CarryDays"/>). A deletion has no day in a table keyed by id.</summary>
    public static bool Aged(string key, JsonNode? value, string oldest)
    {
        var slash = key.IndexOf('/');
        if (slash < 0 || Tables.FirstOrDefault(t => t.Name == key[..slash]) is not { Day: { } column } table) return false;
        var at = Array.IndexOf(table.Keys, column);
        var parts = key[(slash + 1)..].Split('|');
        var day = at < 0 ? (value?[column] as JsonValue)?.TryGetValue<string>(out var d) == true ? d : null
            : parts.Length == table.Keys.Length ? parts[at] : null;
        return day is not null && string.CompareOrdinal(day, oldest) < 0;
    }

    /// <summary>
    /// Takes the daily rows that no longer carry out of the index, before <see cref="Record"/>: they are still in
    /// verti.db but not in what <see cref="Collect"/> reads, and must not be taken for deleted rows.
    /// </summary>
    public static void DropAged(Dictionary<string, SyncEntry> index, DateTime today)
    {
        var oldest = Oldest(today);
        foreach (var (key, e) in index.ToList())
            if (e.D is not null && Aged(key, e.D, oldest)) index.Remove(key);
    }

    /// <summary>
    /// Folds this device's records into its index: a new or changed record gets `now`, a vanished one becomes a
    /// deletion at `now`. On the first sync of a device that joins others its records get time 0, so on a clash
    /// (the settings) what the other devices already have wins; the first device's get 1.
    /// </summary>
    public static void Record(Dictionary<string, SyncEntry> index, Dictionary<string, JsonNode> local, long now, bool first, bool joining)
    {
        var start = joining ? 0 : 1;
        foreach (var (key, value) in local)
            if (!index.TryGetValue(key, out var e)) index[key] = new(first ? start : now, value.DeepClone());
            else if (!Same(e.D, value)) index[key] = new(now, value.DeepClone());
        foreach (var (key, e) in index.ToList())
            if (e.D is not null && !local.ContainsKey(key)) index[key] = new(now, null);
    }

    /// <summary>
    /// Takes in the other devices' newer records. Returns what to change here (key → value, null = delete); the index
    /// then holds the merged state, which is this device's file. A tie goes to the higher device id, the same choice on
    /// every device.
    /// </summary>
    public static Dictionary<string, JsonNode?> Merge(Dictionary<string, SyncEntry> index, string device,
        IEnumerable<(string Device, Dictionary<string, SyncEntry> Index)> others, DateTime? today = null)
    {
        var oldest = today is { } t ? Oldest(t) : null;
        var changes = new Dictionary<string, JsonNode?>();
        var owner = index.Keys.ToDictionary(k => k, _ => device);
        foreach (var (other, entries) in others)
            foreach (var (key, e) in entries)
            {
                // A daily row too old to carry, still in the file of a device with an older Verti or another date: left alone.
                if (oldest is not null && e.D is not null && Aged(key, e.D, oldest)) continue;
                if (index.TryGetValue(key, out var mine) && (mine.At > e.At || (mine.At == e.At && string.CompareOrdinal(owner[key], other) >= 0)))
                    continue;
                if (mine is null && e.D is null) { index[key] = e; owner[key] = other; continue; } // a deletion of something never here
                // A joining device keeps its own themes: their list is one record, so it would otherwise lose them to the others'.
                if (key == "settings/" + nameof(AppSettings.CustomThemes) && mine is { At: <= 1 } && UnionThemes(mine.D, e.D) is { } both)
                {
                    if (!Same(mine.D, both)) changes[key] = both.DeepClone();
                    index[key] = new(e.At + 1, both); // newer than theirs, so they take the joined list
                    continue;
                }
                if (!Same(mine?.D, e.D)) changes[key] = e.D?.DeepClone();
                index[key] = e;
                owner[key] = other;
            }
        return changes;
    }

    /// <summary>Their themes plus mine that they lack (up to 50), as a settings record; null when they lack none of mine.</summary>
    private static JsonObject? UnionThemes(JsonNode? mine, JsonNode? theirs)
    {
        if (mine?["v"] is not JsonArray own || theirs?["v"] is not JsonArray other) return null;
        var ids = other.Select(t => t?["id"]?.ToString()).ToHashSet();
        var extra = own.Where(t => !ids.Contains(t?["id"]?.ToString())).ToList();
        if (extra.Count == 0) return null;
        return new JsonObject { ["v"] = new JsonArray(other.Concat(extra).Take(50).Select(t => t?.DeepClone()).ToArray()) };
    }

    /// <summary>Drops deletions older than `before`, so the file doesn't grow forever.</summary>
    public static void Prune(Dictionary<string, SyncEntry> index, long before)
    {
        foreach (var (key, e) in index.ToList())
            if (e.D is null && e.At < before) index.Remove(key);
    }

    /// <summary>
    /// Applies other devices' changes to verti.db and the settings. Returns which areas changed. `skipped` gets the
    /// keys of rows that could not be written here: the caller takes them out of its index, or the next sync would
    /// see a row the index has and verti.db lacks, and send it to the other devices as deleted.
    /// </summary>
    public static HashSet<string> Apply(SqliteConnection db, AppSettings settings, Dictionary<string, JsonNode?> changes, ICollection<string>? skipped = null)
    {
        var changed = new HashSet<string>();
        // One write to the disk for all of it: a device's first sync brings thousands of rows, on the UI thread.
        using var begin = db.CreateCommand();
        begin.CommandText = "BEGIN";
        begin.ExecuteNonQuery();
        try { ApplyAll(db, settings, changes, changed, skipped); }
        finally
        {
            using var commit = db.CreateCommand();
            commit.CommandText = "COMMIT"; // a row that failed was skipped; the rest is kept, as before
            commit.ExecuteNonQuery();
        }
        return changed;
    }

    private static void ApplyAll(SqliteConnection db, AppSettings settings, Dictionary<string, JsonNode?> changes, HashSet<string> changed, ICollection<string>? skipped)
    {
        // Custom themes first, so a theme that comes with them passes its check.
        foreach (var (key, value) in changes.OrderBy(c => c.Key == "settings/" + nameof(AppSettings.CustomThemes) ? 0 : 1))
        {
            var slash = key.IndexOf('/');
            if (slash < 0) continue;
            var (area, id) = (key[..slash], key[(slash + 1)..]);
            try
            {
                if (area == "settings") { if (value is not null && ApplySetting(settings, id, value["v"])) changed.Add("settings:" + id); }
                else if (Tables.FirstOrDefault(t => t.Name == area) is { } table && Exists(db, table.Name))
                {
                    if (value is null) DeleteRow(db, table, id);
                    else if (value is JsonObject row) UpsertRow(db, table, id, row);
                    changed.Add(area);
                }
                else if (value is not null) skipped?.Add(key); // a table this version doesn't have
            }
            catch (Exception ex) when (ex is SqliteException or JsonException or InvalidOperationException or FormatException)
            {
                DebugLog.Write($"device sync: skipped {key}: {ex.Message}");
                if (value is not null) skipped?.Add(key);
            }
        }
    }

    private static bool ApplySetting(AppSettings settings, string name, JsonNode? value)
    {
        if (!SettingRules.TryGetValue(name, out var rule) || !rule(settings, value)) return false;
        var prop = typeof(AppSettings).GetProperty(name)!;
        // Themes go through the same check as the page's (every token a #RRGGBB color).
        var parsed = name == nameof(AppSettings.CustomThemes) ? MainWindow.ParseCustomThemes(JsonSerializer.SerializeToElement(value))
            : value?.Deserialize(prop.PropertyType, Web);
        if (name == nameof(AppSettings.CustomThemes) && parsed is null) return false;
        if (Same(JsonSerializer.SerializeToNode(prop.GetValue(settings), Web), value)) return false;
        prop.SetValue(settings, parsed);
        return true;
    }

    private static void UpsertRow(SqliteConnection db, Table table, string key, JsonObject row)
    {
        var keys = key.Split('|');
        if (keys.Length != table.Keys.Length) throw new FormatException("key parts"); // skipped, not taken for a row that was written
        using var cmd = db.CreateCommand();
        var cols = table.Keys.Concat(table.Columns).ToArray();
        if (table.Unique)
            cmd.CommandText = $"INSERT INTO {table.Name} ({string.Join(", ", cols)}) VALUES ({string.Join(", ", cols.Select(c => "$" + c))})"
                + $" ON CONFLICT({string.Join(", ", table.Keys)}) DO "
                + (table.Columns.Length == 0 ? "NOTHING" : "UPDATE SET " + string.Join(", ", table.Columns.Select(c => $"{c} = excluded.{c}")));
        else // no unique key (drinks): add the row unless an equal one is there
            cmd.CommandText = $"INSERT INTO {table.Name} ({string.Join(", ", cols)}) SELECT {string.Join(", ", cols.Select(c => "$" + c))}"
                + $" WHERE NOT EXISTS (SELECT 1 FROM {table.Name} WHERE {string.Join(" AND ", table.Keys.Select(k => $"{k} = ${k}"))})";
        for (var i = 0; i < table.Keys.Length; i++) cmd.Parameters.AddWithValue("$" + table.Keys[i], KeyValue(keys[i]));
        foreach (var c in table.Columns) cmd.Parameters.AddWithValue("$" + c, Value(row[c]));
        cmd.ExecuteNonQuery();
    }

    private static void DeleteRow(SqliteConnection db, Table table, string key)
    {
        var keys = key.Split('|');
        if (keys.Length != table.Keys.Length) return;
        using var cmd = db.CreateCommand();
        var match = string.Join(" AND ", table.Keys.Select(k => $"{k} = ${k}"));
        cmd.CommandText = table.Unique ? $"DELETE FROM {table.Name} WHERE {match}"
            : $"DELETE FROM {table.Name} WHERE rowid = (SELECT MIN(rowid) FROM {table.Name} WHERE {match})";
        for (var i = 0; i < table.Keys.Length; i++) cmd.Parameters.AddWithValue("$" + table.Keys[i], KeyValue(keys[i]));
        cmd.ExecuteNonQuery();
    }

    /// <summary>Key parts are text, except whole numbers (drinks' ml), which SQLite compares as numbers.</summary>
    private static object KeyValue(string s) => long.TryParse(s, System.Globalization.NumberStyles.AllowLeadingSign, System.Globalization.CultureInfo.InvariantCulture, out var n) ? n : s;

    private static object Value(JsonNode? node) => node switch
    {
        null => DBNull.Value,
        JsonValue v when v.TryGetValue<string>(out var s) => s,
        JsonValue v when v.TryGetValue<bool>(out var b) => b ? 1L : 0L,
        JsonValue v when v.GetValueKind() == JsonValueKind.Number => v.ToJsonString() is var t && long.TryParse(t, out var l) ? l : double.Parse(t, System.Globalization.CultureInfo.InvariantCulture),
        _ => node.ToJsonString(),
    };

    private static JsonNode? Node(object value) => value switch
    {
        DBNull => null,
        long l => JsonValue.Create(l),
        double d => JsonValue.Create(d),
        string s => JsonValue.Create(s),
        _ => JsonValue.Create(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture)),
    };

    private static bool Exists(SqliteConnection db, string table)
    {
        using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = $name";
        cmd.Parameters.AddWithValue("$name", table);
        return (long)cmd.ExecuteScalar()! > 0;
    }

    public static bool Same(JsonNode? a, JsonNode? b) => a is null ? b is null : b is not null && JsonNode.DeepEquals(a, b);

    private static string? Str(JsonNode? v) => v is JsonValue j && j.TryGetValue<string>(out var s) ? s : null;
    private static int? Int(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.Number && int.TryParse(j.ToJsonString(), out var i) ? i : null;
    private static double? Num(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.Number ? double.Parse(j.ToJsonString(), System.Globalization.CultureInfo.InvariantCulture) : null;
    private static bool Bool(AppSettings _, JsonNode? v) => v is JsonValue j && j.GetValueKind() is JsonValueKind.True or JsonValueKind.False;
    private static bool Font(AppSettings _, JsonNode? v) => Str(v) is { } f && System.Text.RegularExpressions.Regex.IsMatch(f, "^[A-Za-z ]{1,40}$");
    private static bool Grams(AppSettings _, JsonNode? v) => Int(v) is >= 0 and <= 1000;
}
