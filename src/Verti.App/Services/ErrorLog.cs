using System.IO;

namespace Verti.Services;

/// <summary>Unexpected errors, in every build: appended to %AppData%\Verti\error.log, which is cut to its newest half past 1 MB.</summary>
public static class ErrorLog
{
    private const long MaxBytes = 1 << 20;
    private static readonly Lock Gate = new();

    public static void Write(object error)
    {
        try
        {
            var path = Path.Combine(AppPaths.DataDir, "error.log");
            lock (Gate)
            {
                if (File.Exists(path) && new FileInfo(path).Length > MaxBytes)
                {
                    var text = File.ReadAllText(path);
                    File.WriteAllText(path, text[(text.Length / 2)..]);
                }
                File.AppendAllText(path, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {error}\n\n");
            }
        }
        catch (IOException) { } // logging must never be the next crash
        catch (UnauthorizedAccessException) { }
    }
}
