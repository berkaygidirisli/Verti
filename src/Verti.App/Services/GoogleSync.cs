using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Windows.Threading;
using Google;
using Google.Apis.Auth.OAuth2.Responses;
using Google.Apis.Calendar.v3;
using Google.Apis.Calendar.v3.Data;
using Google.Apis.Services;
using Google.Apis.Tasks.v1;
using GTask = Google.Apis.Tasks.v1.Data.Task;

namespace Verti.Services;

/// <summary>
/// Two-way sync of local events and to-dos with the active Google account's primary calendar and default task list.
/// Runs on the UI thread (the stores aren't thread-safe); only the network calls are awaited.
/// Each run pushes local changes first, then pulls. A local edit not yet pushed wins over Google's copy.
/// </summary>
public sealed class GoogleSync
{
    private const int PastDays = 30, FutureDays = 365; // calendar window that is pulled

    private readonly AppSettings _settings;
    private readonly EventStore _events;
    private readonly TodoStore _todos;
    private readonly Action _onState;   // account list or status changed
    private readonly Action _onData;    // events or to-dos changed from Google
    private readonly DispatcherTimer _every = new() { Interval = TimeSpan.FromMinutes(5) };
    private readonly DispatcherTimer _soon = new() { Interval = TimeSpan.FromSeconds(3) };
    private bool _running, _again;
    private CancellationTokenSource? _signIn;
    private bool _cancelled;
    private bool _needsSignIn;                           // Google no longer accepts the active account's saved sign-in
    private string _status = "";
    private int _refused;                                // changes Google wouldn't take in this run
    private readonly HashSet<string> _logged = [];       // the refused items already in error.log
    private DateTimeOffset? _lastSync;

    public GoogleSync(AppSettings settings, EventStore events, TodoStore todos, Action onState, Action onData)
    {
        (_settings, _events, _todos, _onState, _onData) = (settings, events, todos, onState, onData);
        _every.Tick += (_, _) => SyncNow();
        _soon.Tick += (_, _) => { _soon.Stop(); SyncNow(); };
        _every.Start();
    }

    private GoogleAccount? Active => _settings.GoogleAccounts.FirstOrDefault(a => a.Key == _settings.GoogleActive);

    public object State() => new
    {
        configured = GoogleAuth.IsConfigured,
        accounts = _settings.GoogleAccounts.Select(a => new { a.Key, a.Email }),
        active = Active?.Key,
        busy = _running || _signIn is not null,
        signingIn = _signIn is not null,
        needsSignIn = _needsSignIn,
        status = _status,
        lastSync = _lastSync,
    };

    /// <summary>A local edit: sync a few seconds later, so a burst of edits goes in one run.</summary>
    public void LocalChanged()
    {
        if (Active is null) return;
        _soon.Stop();
        _soon.Start();
    }

    // ---------- Accounts ----------

    public async void AddAccount()
    {
        if (_signIn is not null) return;
        if (!GoogleAuth.IsConfigured) { SetStatus(Strings.T("Google isn't set up in this build: it was built without google-client.json.")); return; }
        _signIn = new CancellationTokenSource(TimeSpan.FromMinutes(3));
        _cancelled = false;
        SetStatus(Strings.T("Finish signing in in your browser…"));
        try
        {
            var account = await GoogleAuth.SignInAsync(_signIn.Token);
            // The same Google account again: its saved sign-in is replaced and the account stays as it is.
            if (_settings.GoogleAccounts.FirstOrDefault(a => a.Email == account.Email) is { } old)
            {
                await GoogleAuth.KeepKeyAsync(account.Key, old.Key);
                account = old;
            }
            else _settings.GoogleAccounts.Add(account);
            _settings.GoogleActive = account.Key;
            SettingsStore.Save(_settings);
            _status = "";
            _needsSignIn = false;
        }
        catch (OperationCanceledException) { _status = _cancelled ? "" : Strings.T("Sign-in timed out. Try again."); }
        catch (Exception ex)
        {
            DebugLog.Write($"google sign-in failed: {ex}");
            _status = Strings.T("Sign-in failed: {0}", ex.Message);
        }
        finally
        {
            _signIn.Dispose();
            _signIn = null;
        }
        _onState();
        SyncNow();
    }

    /// <summary>Stops waiting for the browser, e.g. after its tab was closed.</summary>
    public void CancelSignIn()
    {
        _cancelled = true;
        _signIn?.Cancel();
    }

    public void Use(string key)
    {
        if (_settings.GoogleAccounts.All(a => a.Key != key)) return;
        _settings.GoogleActive = key;
        SettingsStore.Save(_settings);
        _lastSync = null;
        _needsSignIn = false;
        SetStatus("");
        SyncNow();
    }

    public async void SignOut(string key)
    {
        var account = _settings.GoogleAccounts.FirstOrDefault(a => a.Key == key);
        if (account is null) return;
        await GoogleAuth.SignOutAsync(key);
        _settings.GoogleAccounts.Remove(account);
        if (_settings.GoogleActive == key) _settings.GoogleActive = _settings.GoogleAccounts.FirstOrDefault()?.Key;
        SettingsStore.Save(_settings);
        _lastSync = null;
        _needsSignIn = false;
        SetStatus("");
        SyncNow();
    }

    // ---------- Sync ----------

    public async void SyncNow()
    {
        if (Active is not { } account || !GoogleAuth.IsConfigured || _signIn is not null) return;
        if (_running) { _again = true; return; }
        _running = true;
        _onState();
        try
        {
            do
            {
                _again = false;
                var cred = await GoogleAuth.LoadAsync(account.Key, CancellationToken.None);
                if (cred is null) { _status = Strings.T("Signed out at Google. Sign in again."); _needsSignIn = true; break; }
                var init = new BaseClientService.Initializer { HttpClientInitializer = cred, ApplicationName = "Verti" };
                using var calendar = new CalendarService(init);
                using var tasks = new TasksService(init);
                _refused = 0;
                await SyncEvents(calendar, account.Email);
                await SyncTodos(tasks, account.Email);
                _lastSync = DateTimeOffset.Now;
                _needsSignIn = false;
                _status = _refused == 0 ? "" : Strings.T("Google didn't accept {0} of your changes. They stay on this device.", _refused);
                _onData();
            } while (_again && Active?.Key == account.Key);
        }
        catch (TokenResponseException ex)
        {
            DebugLog.Write($"google token: {ex.Message}");
            _status = Strings.T("Google sign-in expired. Sign in again.");
            _needsSignIn = true;
        }
        catch (Exception ex)
        {
            DebugLog.Write($"google sync failed: {ex}");
            _status = ex is HttpRequestException ? Strings.T("Offline. Will retry.") : Strings.T("Sync failed: {0}", ex.Message);
            _onData(); // a partial run may have changed things
        }
        finally
        {
            _running = false;
            _onState();
            if (_again) SyncNow(); // e.g. the account was switched mid-run
        }
    }

    private void SetStatus(string status)
    {
        _status = status;
        _onState();
    }

    private static bool IsGone(GoogleApiException ex) => ex.HttpStatusCode is HttpStatusCode.NotFound or HttpStatusCode.Gone;

    /// <summary>
    /// Google won't take this one item (an event the owner may not change, a value it rejects), and asking again
    /// gives the same answer: the run goes on with the next item. Not a sign-in that ran out (401) or too many
    /// requests (429, or 403 with a limit as its reason), which stop every item alike and end the run.
    /// </summary>
    public static bool IsRefused(GoogleApiException ex) =>
        (int)ex.HttpStatusCode is >= 400 and < 500 and not 401 and not 429
        && ex.Error?.Errors?.Any(e => e.Reason is { } r && (r.Contains("ateLimit", StringComparison.Ordinal) || r.Contains("quota", StringComparison.OrdinalIgnoreCase))) != true;

    /// <summary>A refused change stays queued (it is tried again each run) and the rest of the run goes on.</summary>
    private void Refused(string what, string id, GoogleApiException ex)
    {
        _refused++;
        DebugLog.Write($"google refused {what} {id}: {ex.Message}");
        if (_logged.Add(what + id)) ErrorLog.Write($"Google sync: Google refused the change to {what} {id} ({(int)ex.HttpStatusCode}): {ex.Message}");
    }

    // ---------- Calendar ----------

    private async Task SyncEvents(CalendarService api, string account)
    {
        foreach (var p in _events.Pending(account))
        {
            try
            {
                if (p.Deleted)
                {
                    if (p.GoogleId is not null)
                    {
                        try { await api.Events.Delete("primary", p.GoogleId).ExecuteAsync(); }
                        catch (GoogleApiException ex) when (IsGone(ex)) { }
                    }
                    _events.Purge(p.Event.Id);
                    continue;
                }

                Event? saved = null;
                if (p.GoogleId is not null)
                {
                    // Get + Update rather than Patch: switching all-day <-> timed has to clear the other kind of start/end,
                    // and the fields Verti doesn't know (guests, reminders, colour) stay as they are.
                    try
                    {
                        var remote = await api.Events.Get("primary", p.GoogleId).ExecuteAsync();
                        Fill(remote, p.Event);
                        saved = await api.Events.Update(remote, "primary", p.GoogleId).ExecuteAsync();
                    }
                    catch (GoogleApiException ex) when (IsGone(ex)) { } // deleted at Google meanwhile: the local edit wins, so add it again
                }
                saved ??= await api.Events.Insert(Fill(new Event(), p.Event), "primary").ExecuteAsync();
                if (!_events.MarkPushed(p.Event.Id, saved.Id, account, p.Dirty))
                {
                    // Deleted here while it was on its way: Google must not keep it, or the pull below brings it back.
                    try { await api.Events.Delete("primary", saved.Id).ExecuteAsync(); }
                    catch (GoogleApiException ex) when (IsGone(ex)) { }
                }
            }
            catch (GoogleApiException ex) when (IsRefused(ex)) { Refused("event", p.Event.Id, ex); }
        }

        var today = DateOnly.FromDateTime(DateTime.Today);
        var from = today.AddDays(-PastDays);
        var to = today.AddDays(FutureDays);
        var seen = new HashSet<string>();
        string? page = null;
        do
        {
            var req = api.Events.List("primary");
            req.TimeMinDateTimeOffset = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue));
            req.TimeMaxDateTimeOffset = new DateTimeOffset(to.AddDays(1).ToDateTime(TimeOnly.MinValue));
            req.SingleEvents = true; // recurring events come as their single occurrences
            req.MaxResults = 2500;
            req.PageToken = page;
            var res = await req.ExecuteAsync();
            foreach (var e in res.Items ?? [])
            {
                if (ToLocal(e) is not { } x) continue;
                seen.Add(e.Id);
                _events.ApplyRemote(account, e.Id, x.Title, x.Date, x.Start, x.End, x.Note);
            }
            page = res.NextPageToken;
        } while (page is not null);

        _events.RemoveMissing(account, Day(from), Day(to), seen);
    }

    private static string Day(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];

    /// <summary>Google's event in Verti's shape: one day, start/end times on that day. Null = skip.</summary>
    public static (string Title, string Date, string? Start, string? End, string Note)? ToLocal(Event e)
    {
        var title = Clip(string.IsNullOrWhiteSpace(e.Summary) ? "(No title)" : e.Summary.Trim(), 200);
        var note = Clip(e.Description ?? "", 2000);
        if (e.Start?.Date is { } allDay) return (title, allDay, null, null, note);
        if (e.Start?.DateTimeDateTimeOffset is not { } s) return null;
        var start = s.ToLocalTime();
        string? end = null;
        // Verti's events are within one day; an end on another day is dropped.
        if (e.End?.DateTimeDateTimeOffset?.ToLocalTime() is { } en && en.Date == start.Date && en > start)
            end = en.ToString("HH:mm", CultureInfo.InvariantCulture);
        return (title, start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), start.ToString("HH:mm", CultureInfo.InvariantCulture), end, note);
    }

    /// <summary>
    /// Puts Verti's fields on a Google event. Only what was changed here is written: Verti's copy of a Google event is
    /// narrower than Google's (one day, a title of 200 and a note of 2,000 characters), so writing it all back would
    /// cut a holiday of several days down to one, a night event down to an hour and a long description short.
    /// A moved event keeps the length Verti can't show (days, or an end past midnight). Google needs an end:
    /// a new all-day event ends the next day, a new one without an end time lasts one hour.
    /// </summary>
    public static Event Fill(Event g, CalendarEvent e)
    {
        var was = g.Start is null ? null : ToLocal(g); // Google's event as Verti shows it; null = a new event
        if (was?.Title != e.Title) g.Summary = e.Title;
        if (was?.Note != e.Note) g.Description = e.Note;
        if (was is { } w && w.Date == e.Date && w.Start == e.Start && w.End == e.End) return g; // same day and times: Google's own stay

        var day = DateOnly.ParseExact(e.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (e.Start is null)
        {
            var days = 1;
            if (was is { Start: null } && DateOnly.TryParseExact(g.Start?.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var first)
                && DateOnly.TryParseExact(g.End?.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var last))
                days = Math.Max(1, last.DayNumber - first.DayNumber);
            g.Start = new EventDateTime { Date = e.Date };
            g.End = new EventDateTime { Date = Day(day.AddDays(days)) };
            return g;
        }
        var start = At(day, e.Start);
        var length = TimeSpan.FromHours(1);
        // Timed before, with an end Verti can't show (on another day): the event keeps its length.
        if (e.End is null && was is { Start: not null, End: null } && g.Start?.DateTimeDateTimeOffset is { } s0 && g.End?.DateTimeDateTimeOffset is { } e0 && e0 > s0)
            length = e0 - s0;
        g.Start = new EventDateTime { DateTimeDateTimeOffset = start };
        g.End = new EventDateTime { DateTimeDateTimeOffset = e.End is null ? start + length : At(day, e.End) };
        return g;
    }

    private static DateTimeOffset At(DateOnly day, string time)
    {
        var local = day.ToDateTime(TimeOnly.ParseExact(time, "HH:mm", CultureInfo.InvariantCulture));
        return new DateTimeOffset(local, TimeZoneInfo.Local.GetUtcOffset(local));
    }

    // ---------- Tasks ----------

    private async Task SyncTodos(TasksService api, string account)
    {
        const string list = "@default";
        foreach (var p in _todos.Pending(account))
        {
            try
            {
                if (p.Deleted)
                {
                    if (p.GoogleId is not null)
                    {
                        try { await api.Tasks.Delete(list, p.GoogleId).ExecuteAsync(); }
                        catch (GoogleApiException ex) when (IsGone(ex)) { }
                    }
                    _todos.Purge(p.Todo.Id);
                    continue;
                }

                var task = new GTask { Title = p.Todo.Text, Status = p.Todo.Done ? "completed" : "needsAction" };
                GTask? saved = null;
                if (p.GoogleId is not null)
                {
                    try { saved = await api.Tasks.Patch(task, list, p.GoogleId).ExecuteAsync(); }
                    catch (GoogleApiException ex) when (IsGone(ex)) { }
                }
                saved ??= await api.Tasks.Insert(task, list).ExecuteAsync();
                if (!_todos.MarkPushed(p.Todo.Id, saved.Id, account, p.Dirty))
                {
                    // Deleted here while it was on its way: Google must not keep it, or the pull below brings it back.
                    try { await api.Tasks.Delete(list, saved.Id).ExecuteAsync(); }
                    catch (GoogleApiException ex) when (IsGone(ex)) { }
                }
            }
            catch (GoogleApiException ex) when (IsRefused(ex)) { Refused("to-do", p.Todo.Id, ex); }
        }

        var seen = new HashSet<string>();
        string? page = null;
        do
        {
            var req = api.Tasks.List(list);
            req.ShowCompleted = true;
            req.ShowHidden = true; // completed tasks cleared in Google's own apps
            req.MaxResults = 100;
            req.PageToken = page;
            var res = await req.ExecuteAsync();
            foreach (var t in res.Items ?? [])
            {
                if (t.Deleted == true || string.IsNullOrWhiteSpace(t.Title)) continue;
                seen.Add(t.Id);
                _todos.ApplyRemote(account, t.Id, Clip(t.Title.Trim(), 500), t.Status == "completed");
            }
            page = res.NextPageToken;
        } while (page is not null);

        _todos.RemoveMissing(account, seen);
    }
}
