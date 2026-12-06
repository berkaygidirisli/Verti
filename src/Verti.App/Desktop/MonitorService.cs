using System.Runtime.InteropServices;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>`Work` is the monitor minus the taskbar (and other docked bars).</summary>
internal sealed record MonitorInfo(string Device, Win32.RECT Bounds, Win32.RECT Work, bool IsPrimary)
{
    public bool IsPortrait => Bounds.Height > Bounds.Width;
}

internal static class MonitorService
{
    public static List<MonitorInfo> All()
    {
        var list = new List<MonitorInfo>();
        Win32.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero,
            (IntPtr handle, IntPtr hdc, ref Win32.RECT rect, IntPtr data) =>
            {
                var info = new Win32.MONITORINFOEX { cbSize = Marshal.SizeOf<Win32.MONITORINFOEX>() };
                if (Win32.GetMonitorInfo(handle, ref info))
                    list.Add(new MonitorInfo(info.szDevice, info.rcMonitor, info.rcWork, (info.dwFlags & 1) != 0));
                return true;
            }, IntPtr.Zero);
        return list;
    }

    /// <summary>The configured monitor, else the first portrait one, else the primary.</summary>
    public static MonitorInfo Pick(string? device)
    {
        var all = All();
        return all.FirstOrDefault(m => device is not null && m.Device == device)
            ?? all.FirstOrDefault(m => m.IsPortrait)
            ?? all.FirstOrDefault(m => m.IsPrimary)
            ?? all.First();
    }
}
