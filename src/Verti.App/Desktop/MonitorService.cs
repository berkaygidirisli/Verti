using System.Runtime.InteropServices;
using Verti.Native;

namespace Verti.Desktop;

/// <summary>
/// `Work` is the monitor minus the taskbar (and other docked bars). `Device` (\\.\DISPLAY2) is only Windows' number
/// for now: the same screen can come up as another number after a restart. `Id` stays with the screen and its
/// connector (\\?\DISPLAY#VSC0E39#5&amp;195adbcb&amp;0&amp;UID4355#{…}); empty when Windows doesn't give one.
/// </summary>
internal sealed record MonitorInfo(string Device, Win32.RECT Bounds, Win32.RECT Work, bool IsPrimary, string Id = "")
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
                {
                    var device = new Win32.DISPLAY_DEVICE { cb = Marshal.SizeOf<Win32.DISPLAY_DEVICE>() };
                    var id = Win32.EnumDisplayDevices(info.szDevice, 0, ref device, Win32.EDD_GET_DEVICE_INTERFACE_NAME) ? device.DeviceID : "";
                    list.Add(new MonitorInfo(info.szDevice, info.rcMonitor, info.rcWork, (info.dwFlags & 1) != 0, id ?? ""));
                }
                return true;
            }, IntPtr.Zero);
        return list;
    }

    /// <summary>
    /// The configured monitor, else the first portrait one, else the primary. With an id saved the device name is
    /// not looked at: after a restart it can be another screen's (Verti then sat on the wrong monitor).
    /// </summary>
    public static MonitorInfo Pick(string? id, string? device) => Pick(All(), id, device);

    internal static MonitorInfo Pick(List<MonitorInfo> all, string? id, string? device) =>
        (string.IsNullOrEmpty(id)
            ? all.FirstOrDefault(m => device is not null && m.Device == device)
            : all.FirstOrDefault(m => m.Id == id))
        ?? all.FirstOrDefault(m => m.IsPortrait)
        ?? all.FirstOrDefault(m => m.IsPrimary)
        ?? all.First();
}
