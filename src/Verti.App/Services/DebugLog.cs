using System.Diagnostics;
using System.IO;

namespace Verti.Services;

/// <summary>Debug builds only: appends a line to %AppData%\Verti\debug.log (for desktop-input issues that need the real desktop).</summary>
public static class DebugLog
{
    private static readonly object Gate = new();

    [Conditional("DEBUG")]
    public static void Write(string line)
    {
        // Called from several threads (hooks, timers, sync); a log line is never worth a crash.
        lock (Gate)
        {
            try { File.AppendAllText(Path.Combine(AppPaths.DataDir, "debug.log"), $"{DateTime.Now:HH:mm:ss.fff} {line}\n"); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
    }
}
