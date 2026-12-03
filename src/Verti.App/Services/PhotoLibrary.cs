using System.IO;

namespace Verti.Services;

/// <summary>
/// The photo album's pictures: every image in the chosen folders and their subfolders. The host answers requests for
/// https://photos.verti.local/&lt;folder index&gt;/&lt;path&gt; itself (MainWindow), with <see cref="Resolve"/>, so files are
/// read straight from disk and only images inside a chosen folder can ever be served.
/// </summary>
public static class PhotoLibrary
{
    public const string Origin = "https://photos.verti.local/";
    private const int MaxPhotos = 10_000;
    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".png"] = "image/png", [".webp"] = "image/webp",
        [".gif"] = "image/gif", [".bmp"] = "image/bmp", [".avif"] = "image/avif",
    };

    /// <summary>URLs of the folders' images; a missing or unreadable folder adds none. Slow on big trees: call off the UI thread.</summary>
    public static List<string> List(IReadOnlyList<string> folders)
    {
        var urls = new List<string>();
        var options = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true };
        for (var i = 0; i < folders.Count && urls.Count < MaxPhotos; i++)
        {
            try
            {
                urls.AddRange(Directory.EnumerateFiles(folders[i], "*", options)
                    .Where(f => Types.ContainsKey(Path.GetExtension(f)))
                    .Take(MaxPhotos - urls.Count)
                    .Select(f => $"{Origin}{i}/" + string.Join('/', Path.GetRelativePath(folders[i], f).Split('\\').Select(Uri.EscapeDataString))));
            }
            catch (Exception ex)
            {
                DebugLog.Write($"photo folder unreadable: {ex.Message}");
            }
        }
        return urls;
    }

    /// <summary>The background picture's file and content type, if it is still an image on disk.</summary>
    public static (string Path, string Type)? Image(string path) =>
        File.Exists(path) && Types.TryGetValue(Path.GetExtension(path), out var type) ? (path, type) : null;

    /// <summary>The file and content type a photo URL stands for; null unless it is an image inside one of the folders.</summary>
    public static (string Path, string Type)? Resolve(string url, IReadOnlyList<string> folders)
    {
        if (!url.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) return null;
        var rest = new Uri(url).AbsolutePath.TrimStart('/'); // drops any ?query or #fragment
        var slash = rest.IndexOf('/');
        if (slash < 1 || !int.TryParse(rest[..slash], out var index) || index < 0 || index >= folders.Count) return null;

        var root = Path.GetFullPath(folders[index]).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var file = Path.GetFullPath(Path.Combine(root, Uri.UnescapeDataString(rest[(slash + 1)..])));
        // GetFullPath resolves "..", so this keeps every request inside the folder.
        if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) return null;
        return Types.TryGetValue(Path.GetExtension(file), out var type) ? (file, type) : null;
    }
}
