using System.IO;

namespace Verti.Services;

/// <summary>
/// The photo album's pictures: every image in the chosen folders and their subfolders, served at
/// https://photos.verti.local/&lt;folder index&gt;/&lt;path&gt; (<see cref="FolderFiles"/>).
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

    /// <summary>URLs of the folders' images. Slow on big trees: call off the UI thread.</summary>
    public static List<string> List(IReadOnlyList<string> folders) => FolderFiles.List(folders, Types.ContainsKey)
        .Take(MaxPhotos).Select(f => FolderFiles.Url(Origin, f.Index, folders[f.Index], f.File)).ToList();

    /// <summary>An image file's content type from its extension; null for other files.</summary>
    public static string? TypeOf(string path) => Types.TryGetValue(Path.GetExtension(path), out var type) ? type : null;

    /// <summary>The file and content type a photo URL stands for; null unless it is an image inside one of the folders.</summary>
    public static (string Path, string Type)? Resolve(string url, IReadOnlyList<string> folders) =>
        FolderFiles.Resolve(url, Origin, folders) is { } file && TypeOf(file) is { } type ? (file, type) : null;
}
