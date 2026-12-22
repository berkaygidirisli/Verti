using System.Diagnostics;
using System.IO;
using System.Text;

namespace Verti.Services;

/// <summary>
/// What a command wrote, as a card shows it: the last lines, without the terminal's control codes. A program that
/// draws (an animation) clears the screen or moves to its top before each picture; here that starts the text anew.
/// shortcut: no cursor addressing or colors, a picture is whatever follows the last clear; write a real terminal
/// emulator when a program that draws in place (htop) should look right.
/// </summary>
public sealed class TermBuffer
{
    public const int MaxLines = 200, MaxLine = 500;
    private readonly List<string> _lines = [];
    private readonly StringBuilder _line = new();
    private StringBuilder? _escape; // an escape sequence that has begun
    private bool _return; // a carriage return: the next character starts the line over

    public string Text => string.Join('\n', _lines.Append(_line.ToString()));

    public void Clear()
    {
        _lines.Clear();
        _line.Clear();
        _return = false;
    }

    public void Feed(ReadOnlySpan<char> text)
    {
        foreach (var c in text)
        {
            if (_escape is { } e)
            {
                e.Append(c);
                // ESC [ … letter (CSI), or ESC and one character. Clear screen (2J, 3J), cursor home (H) and reset (ESC c) start anew.
                var csi = e.Length > 1 && e[0] == '[';
                if (csi && e.Length <= 32 && c is not (>= '@' and <= '~') || e.Length == 1 && c == '[') continue;
                var seq = e.ToString();
                if (seq is "c" or "[2J" or "[3J" or "[H" or "[1;1H" or "[;H") Clear();
                _escape = null;
            }
            else if (c == '\u001b') _escape = new StringBuilder();
            else if (c == '\n')
            {
                if (_lines.Count == MaxLines) _lines.RemoveAt(0);
                _lines.Add(_line.ToString());
                _line.Clear();
                _return = false;
            }
            else if (c == '\r') _return = true;
            else if (c == '\f') Clear();
            else if (c == '\t' || !char.IsControl(c))
            {
                if (_return) _line.Clear();
                _return = false;
                if (_line.Length < MaxLine) _line.Append(c == '\t' ? ' ' : c);
            }
        }
    }
}

/// <summary>
/// Runs the command cards' commands (Services/CustomCardStore.cs: only those the owner allowed) and reports what
/// they write. A command runs as the owner, as Verti does (without admin), through cmd.exe, in his user folder,
/// without a window. `every` 0: once, for as long as it runs; else again that many seconds after it ends.
/// shortcut: a Verti that crashes leaves its commands running; put them in a job object (kill on close) if that bites.
/// </summary>
public sealed class CommandRunner : IDisposable
{
    private readonly Action<string, object> _report; // (card id, the commandOutput message); called on a timer thread
    private readonly Dictionary<string, Job> _jobs = [];
    private readonly Timer _flush;

    public CommandRunner(Action<string, object> report)
    {
        _report = report;
        // What a command writes goes to the page at most 4 times a second, however fast it writes.
        _flush = new Timer(_ => Flush(), null, 250, 250);
    }

    /// <summary>The commands that should be running now; the others stop. One that stays is reported again.</summary>
    public void Set(IEnumerable<(string Id, string Command, int Every)> wanted)
    {
        var want = wanted.ToDictionary(w => w.Id);
        lock (_jobs)
        {
            foreach (var (id, job) in _jobs.ToList())
            {
                if (want.TryGetValue(id, out var w) && w.Command == job.Command && w.Every == job.Every) continue;
                job.Stop();
                _jobs.Remove(id);
            }
            foreach (var w in want.Values)
            {
                if (_jobs.TryGetValue(w.Id, out var running)) running.Dirty = true;
                else _jobs[w.Id] = new Job(w.Command, w.Every);
            }
        }
    }

    /// <summary>Starts a command that has ended again (the card's "Run again").</summary>
    public void Restart(string id)
    {
        lock (_jobs)
        {
            if (!_jobs.TryGetValue(id, out var job) || job.Running) return;
            job.Stop();
            _jobs[id] = new Job(job.Command, job.Every);
        }
    }

    private void Flush()
    {
        List<(string, object)> reports;
        lock (_jobs) reports = _jobs.Where(j => j.Value.Dirty).Select(j => (j.Key, j.Value.Report(j.Key))).ToList();
        foreach (var (id, report) in reports) _report(id, report);
    }

    public void Dispose()
    {
        _flush.Dispose();
        Set([]);
    }

    private sealed class Job
    {
        public readonly string Command;
        public readonly int Every;
        public volatile bool Dirty = true;
        public volatile bool Running;
        private readonly TermBuffer _out = new();
        private readonly CancellationTokenSource _stop = new();
        private Process? _process;
        private int? _exit;
        private bool _fresh; // a new run: its first output replaces the last run's

        public Job(string command, int every)
        {
            (Command, Every) = (command, every);
            _ = Task.Run(Loop);
        }

        public object Report(string id)
        {
            lock (_out)
            {
                Dirty = false;
                return new { id, text = _out.Text, running = Running, exit = _exit };
            }
        }

        public void Stop()
        {
            _stop.Cancel();
            Kill();
        }

        private void Kill()
        {
            try { _process?.Kill(entireProcessTree: true); }
            catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
        }

        private async Task Loop()
        {
            try
            {
                do
                {
                    await Run();
                    if (Every > 0) await Task.Delay(TimeSpan.FromSeconds(Every), _stop.Token);
                }
                while (Every > 0 && !_stop.IsCancellationRequested);
            }
            catch (OperationCanceledException) { }
        }

        private async Task Run()
        {
            var info = new ProcessStartInfo
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
                WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            };
            if (OperatingSystem.IsWindows())
            {
                // /s /c "…": cmd takes what is between the outer quotes as typed. Code page 65001: its output as UTF-8.
                info.FileName = "cmd.exe";
                info.Arguments = $"/d /s /c \"chcp 65001>nul & {Command}\"";
            }
            else
            {
                info.FileName = "/bin/sh"; // the tests on other systems
                info.ArgumentList.Add("-c");
                info.ArgumentList.Add(Command);
            }
            lock (_out) (_fresh, _exit) = (true, null);
            try
            {
                using var process = Process.Start(info)!;
                _process = process;
                Running = Dirty = true;
                if (_stop.IsCancellationRequested) Kill(); // stopped while it started
                process.StandardInput.Close(); // nobody types: a command that asks gets the end of its input
                await Task.WhenAll(Pump(process.StandardOutput), Pump(process.StandardError));
                await process.WaitForExitAsync();
                lock (_out)
                {
                    if (_fresh) _out.Clear(); // it wrote nothing
                    _exit = process.ExitCode;
                }
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException)
            {
                lock (_out)
                {
                    _out.Clear();
                    _out.Feed(e.Message);
                    _exit = -1;
                }
            }
            _process = null;
            Running = false;
            Dirty = true;
        }

        private async Task Pump(StreamReader from)
        {
            var chunk = new char[4096];
            int n;
            while ((n = await from.ReadAsync(chunk)) > 0)
            {
                lock (_out)
                {
                    if (_fresh) _out.Clear();
                    _fresh = false;
                    _out.Feed(chunk.AsSpan(0, n));
                }
                Dirty = true;
            }
        }
    }
}
