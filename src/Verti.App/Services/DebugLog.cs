using System.Diagnostics;
using System.IO;

namespace Verti.Services;

/// <summary>Debug builds only: appends a line to %AppData%\Verti\debug.log (for desktop-input issues that need the real desktop).</summary>
public static class DebugLog
{
    [Conditional("DEBUG")]
    public static void Write(string line) =>
        File.AppendAllText(Path.Combine(AppPaths.DataDir, "debug.log"), $"{DateTime.Now:HH:mm:ss.fff} {line}\n");
}
