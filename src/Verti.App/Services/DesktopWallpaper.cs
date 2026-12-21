using System.IO;
using System.Runtime.InteropServices;
using Verti.Native;

namespace Verti.Services;

/// <summary>
/// The picture Windows shows on a monitor and how it is fitted, from the shell's IDesktopWallpaper. Verti draws it
/// behind see-through cards, so the desktop looks the same under Verti. Call on an STA thread (the UI thread).
/// </summary>
internal static class DesktopWallpaper
{
    /// <summary>
    /// The wallpaper file of the monitor whose top-left corner is at (left, top), and its fit as a CSS keyword
    /// (cover, contain, stretch, center, tile); null when Windows shows a solid color. When the file itself is gone
    /// (moved or deleted after it was set), Windows goes on showing its own copy of it, and so does Verti.
    /// </summary>
    public static (string Path, string Fit)? For(int left, int top)
    {
        IDesktopWallpaper? shell = null;
        try
        {
            shell = (IDesktopWallpaper)new DesktopWallpaperClass();
            string? monitor = null;
            for (uint i = 0; i < shell.GetMonitorDevicePathCount(); i++)
            {
                var id = shell.GetMonitorDevicePathAt(i);
                var r = shell.GetMonitorRECT(id);
                if (r.Left == left && r.Top == top) { monitor = id; break; }
            }
            var path = shell.GetWallpaper(monitor); // null: the picture all monitors share
            if (string.IsNullOrEmpty(path)) return null;
            if (Existing(path, CachedCopy) is not { } file) return null;
            path = file;
            var fit = shell.GetPosition() switch
            {
                0 => "center",
                1 => "tile",
                2 => "stretch",
                3 => "contain",
                _ => "cover", // fill; span is approximated by filling this monitor
            };
            return (path, fit);
        }
        catch (Exception ex) when (ex is COMException or InvalidCastException)
        {
            DebugLog.Write($"wallpaper unreadable: {ex.Message}");
            return null;
        }
        finally
        {
            if (shell is not null) Marshal.ReleaseComObject(shell);
        }
    }

    /// <summary>Windows' own copy of the wallpaper (a JPEG without an extension), which it draws the desktop from.</summary>
    private static string CachedCopy => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Microsoft", "Windows", "Themes", "TranscodedWallpaper");

    /// <summary>The wallpaper's file, or Windows' copy of it when the file is gone; null when neither is there.</summary>
    internal static string? Existing(string path, string cached) =>
        File.Exists(path) ? path : File.Exists(cached) ? cached : null;

    [ComImport, Guid("C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD")]
    private class DesktopWallpaperClass;

    // Only the methods up to GetPosition, in the interface's order (the rest are never called).
    [ComImport, Guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDesktopWallpaper
    {
        void SetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string? monitorId, [MarshalAs(UnmanagedType.LPWStr)] string wallpaper);
        [return: MarshalAs(UnmanagedType.LPWStr)] string GetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string? monitorId);
        [return: MarshalAs(UnmanagedType.LPWStr)] string GetMonitorDevicePathAt(uint index);
        uint GetMonitorDevicePathCount();
        Win32.RECT GetMonitorRECT([MarshalAs(UnmanagedType.LPWStr)] string monitorId);
        void SetBackgroundColor(uint color);
        uint GetBackgroundColor();
        void SetPosition(int position);
        int GetPosition();
    }
}
