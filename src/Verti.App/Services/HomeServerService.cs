using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Verti.Services;

/// <summary>
/// Reads the home server's status from Glances' REST API (v4, or v3 for Glances 3; run as <c>glances -w</c>, port 61208) for the
/// "Home server" card. Runs on the UI thread; the requests themselves are async.
/// </summary>
public sealed class HomeServerService
{
    private const int DefaultPort = 61208;
    // Glances' replies are a few KB; the cap keeps a wrong or hostile address from filling memory.
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(3), MaxResponseContentBufferSize = 1 << 20 };
    private static string PasswordFile => Path.Combine(AppPaths.DataDir, "glances.pwd");
    private static readonly HashSet<string> SkipFs = ["overlay", "tmpfs", "squashfs", "devtmpfs", "proc", "sysfs"];

    private bool _busy;
    private AuthenticationHeaderValue? _auth = LoadAuth();
    private int _api = 4; // Glances 4 serves only API v4, Glances 3 (e.g. Debian/Ubuntu's apt package) only v3

    /// <summary>"192.168.1.20", "192.168.1.20:61208" or "http://host:port" → the server root; null if unusable.</summary>
    public static Uri? ApiRoot(string? address)
    {
        address = address?.Trim();
        if (string.IsNullOrEmpty(address)) return null;
        if (!Uri.TryCreate(address.Contains("://") ? address : "http://" + address, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https")) return null;
        // shortcut: a Glances served on port 80/443 itself can't be reached, as no port means Glances' own; fine for a home server.
        var port = uri.IsDefaultPort ? DefaultPort : uri.Port;
        return new UriBuilder(uri.Scheme, uri.Host, port, "/").Uri;
    }

    public bool HasPassword => _auth is not null;

    /// <summary>
    /// Saves the password of <c>glances -w --password</c> (user "glances"), encrypted for this Windows user like the
    /// Google tokens; empty removes it.
    /// </summary>
    public void SetPassword(string password)
    {
        if (password.Length == 0) File.Delete(PasswordFile);
        else File.WriteAllBytes(PasswordFile, ProtectedData.Protect(Encoding.UTF8.GetBytes(password), null, DataProtectionScope.CurrentUser));
        _auth = LoadAuth();
    }

    private static AuthenticationHeaderValue? LoadAuth()
    {
        try
        {
            if (!File.Exists(PasswordFile)) return null;
            var password = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(PasswordFile), null, DataProtectionScope.CurrentUser));
            // shortcut: the user name is Glances' default "glances"; add a setting if someone starts it with --username.
            return new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes("glances:" + password)));
        }
        catch (Exception ex)
        {
            DebugLog.Write($"glances password unreadable: {ex.Message}");
            return null;
        }
    }

    /// <summary>The <c>server</c> message: null without an address, else the status or why it couldn't be read.</summary>
    public async Task<object?> Sample(string? address)
    {
        if (ApiRoot(address) is not { } root) return string.IsNullOrWhiteSpace(address) ? null : new { address, online = false, error = Strings.T("That address doesn't look right.") };
        if (_busy) return null; // the previous poll still runs; the caller skips null while an address is set
        _busy = true;
        try
        {
            try { return await Read(address!, new Uri(root, $"api/{_api}/"), _auth); }
            catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
            {
                _api = _api == 4 ? 3 : 4; // the other Glances version
                return await Read(address!, new Uri(root, $"api/{_api}/"), _auth);
            }
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized)
        {
            return new { address, online = false, error = Strings.T(_auth is null ? "The server asks for a password. Add it in Settings." : "The server didn't accept the password.") };
        }
        catch (Exception ex)
        {
            return new { address, online = false, error = ex is HttpRequestException or TaskCanceledException ? Strings.T("Can't reach the server at {0}.", root.Authority) : Strings.T("The server answered something unexpected. Is Glances running on it?") };
        }
        finally { _busy = false; }
    }

    private static async Task<object> Read(string address, Uri root, AuthenticationHeaderValue? auth)
    {
        var quick = Get(root, auth, "quicklook");
        var mem = Get(root, auth, "mem");
        var fs = Get(root, auth, "fs");
        var system = Get(root, auth, "system");
        var sensors = Get(root, auth, "sensors");
        var uptime = Get(root, auth, "uptime");
        var containers = Containers(root, auth);
        await Task.WhenAll(quick, mem, fs, system, sensors, uptime);

        using var q = quick.Result; using var m = mem.Result; using var f = fs.Result;
        using var s = system.Result; using var t = sensors.Result; using var u = uptime.Result;
        return new
        {
            address,
            online = true,
            error = (string?)null,
            machine = s.RootElement.TryGetProperty("hostname", out var host) ? host.GetString() : null,
            uptime = u.RootElement.ValueKind == JsonValueKind.String ? u.RootElement.GetString() : null,
            cpu = Number(q.RootElement, "cpu"),
            cpuTemp = CpuTemp(t.RootElement),
            ram = new { usedGb = Gb(Number(m.RootElement, "used")), totalGb = Gb(Number(m.RootElement, "total")) },
            disks = Disks(f.RootElement),
            containers = await containers,
        };
    }

    /// <summary>
    /// The Docker containers (CasaOS apps) as { name, status, cpu }, running ones first, busiest first; null when
    /// Glances has no container data (its plugin is off or can't reach Docker). Glances 4 calls the plugin
    /// "containers", Glances 3 "docker" (which wraps the list in { containers }).
    /// </summary>
    private static async Task<List<object>?> Containers(Uri root, AuthenticationHeaderValue? auth)
    {
        try
        {
            using var doc = await Get(root, auth, root.AbsolutePath.EndsWith("/3/") ? "docker" : "containers");
            var list = doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("containers", out var c) ? c : doc.RootElement;
            if (list.ValueKind != JsonValueKind.Array) return null;
            return list.EnumerateArray()
                .Select(x => (Name: Text(x, "name")?.TrimStart('/'), Status: Text(x, "status") ?? Text(x, "Status") ?? "", Cpu: Number(x, "cpu_percent")))
                .Where(x => !string.IsNullOrEmpty(x.Name))
                .OrderByDescending(x => x.Status == "running").ThenByDescending(x => x.Cpu).ThenBy(x => x.Name)
                .Select(x => (object)new { name = x.Name, status = x.Status, cpu = Math.Round(x.Cpu, 1) }).ToList();
        }
        // A slow Docker answer (a timeout) too: the containers are optional, the rest of the server was read.
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException) { return null; }
    }

    private static string? Text(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static async Task<JsonDocument> Get(Uri root, AuthenticationHeaderValue? auth, string path)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(root, path));
        req.Headers.Authorization = auth;
        using var res = await Http.SendAsync(req);
        res.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await res.Content.ReadAsStreamAsync());
    }

    private static double Number(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;

    private static double Gb(double bytes) => Math.Round(bytes / (1024.0 * 1024 * 1024), 1);

    /// <summary>
    /// The CPU package (Intel "Package id 0", AMD "Tctl"/"Tdie"), else the first core sensor that isn't the
    /// motherboard's ACPI zone ("acpitz", which Glances also files as a core and lists first); null if none.
    /// </summary>
    private static double? CpuTemp(JsonElement sensors)
    {
        if (sensors.ValueKind != JsonValueKind.Array) return null;
        double? fallback = null;
        foreach (var x in sensors.EnumerateArray())
        {
            if (!x.TryGetProperty("type", out var type) || type.GetString() != "temperature_core"
                || !x.TryGetProperty("value", out var v) || v.ValueKind != JsonValueKind.Number) continue;
            var label = x.TryGetProperty("label", out var l) ? l.GetString() ?? "" : "";
            var value = Math.Round(v.GetDouble(), 1);
            if (label.StartsWith("Package") || label.StartsWith("Tctl") || label.StartsWith("Tdie")) return value;
            if (!label.StartsWith("acpitz")) fallback ??= value;
        }
        return fallback;
    }

    /// <summary>
    /// Real drives only: Glances in Docker also lists bind mounts (/etc/hosts …) of the same device, so each device
    /// appears once, under its shortest mount point.
    /// </summary>
    private static List<object> Disks(JsonElement fs)
    {
        var byDevice = new Dictionary<string, (string Mount, double Used, double Size)>();
        if (fs.ValueKind == JsonValueKind.Array)
            foreach (var x in fs.EnumerateArray())
            {
                var device = x.TryGetProperty("device_name", out var d) ? d.GetString() ?? "" : "";
                var type = x.TryGetProperty("fs_type", out var ft) ? ft.GetString() ?? "" : "";
                var mount = x.TryGetProperty("mnt_point", out var mp) ? mp.GetString() ?? "" : "";
                var size = Number(x, "size");
                if (SkipFs.Contains(type) || size < 1024.0 * 1024 * 1024) continue;
                if (!byDevice.TryGetValue(device, out var seen) || mount.Length < seen.Mount.Length)
                    byDevice[device] = (mount, Number(x, "used"), size);
            }
        return byDevice.Values.OrderBy(v => v.Mount)
            .Select(v => (object)new { name = v.Mount, usedGb = Gb(v.Used), totalGb = Gb(v.Size) }).ToList();
    }
}
