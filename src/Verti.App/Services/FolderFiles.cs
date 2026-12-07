using System.IO;

namespace Verti.Services;

/// <summary>
/// Files inside folders the owner chose (photo album, local music), addressed as &lt;origin&gt;&lt;folder index&gt;/&lt;path&gt;.
/// The host answers these URLs itself (MainWindow), so only files inside a chosen folder can ever be served.
/// </summary>
public static class FolderFiles
{
    /// <summary>Every file of the folders and their subfolders whose extension passes; a missing or unreadable folder adds none.</summary>
    public static IEnumerable<(int Index, string File)> List(IReadOnlyList<string> folders, Func<string, bool> wanted)
    {
        var options = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true };
        for (var i = 0; i < folders.Count; i++)
        {
            List<string> files;
            try { files = Directory.EnumerateFiles(folders[i], "*", options).Where(f => wanted(Path.GetExtension(f))).ToList(); }
            catch (Exception ex)
            {
                DebugLog.Write($"folder unreadable: {ex.Message}");
                continue;
            }
            foreach (var f in files) yield return (i, f);
        }
    }

    public static string Url(string origin, int index, string folder, string file) =>
        $"{origin}{index}/" + string.Join('/', Path.GetRelativePath(folder, file).Split('\\').Select(Uri.EscapeDataString));

    /// <summary>The existing file a URL stands for; null unless it is inside one of the folders.</summary>
    public static string? Resolve(string url, string origin, IReadOnlyList<string> folders)
    {
        if (!url.StartsWith(origin, StringComparison.OrdinalIgnoreCase)) return null;
        var rest = Uri.UnescapeDataString(new Uri(url).AbsolutePath)[(new Uri(origin).AbsolutePath.Length)..]; // drops any ?query or #fragment
        var slash = rest.IndexOf('/');
        if (slash < 1 || !int.TryParse(rest[..slash], out var index) || index < 0 || index >= folders.Count) return null;

        var root = Path.GetFullPath(folders[index]).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var file = Path.GetFullPath(Path.Combine(root, rest[(slash + 1)..]));
        // GetFullPath resolves "..", so this keeps every request inside the folder.
        return file.StartsWith(root, StringComparison.OrdinalIgnoreCase) && File.Exists(file) ? file : null;
    }
}
