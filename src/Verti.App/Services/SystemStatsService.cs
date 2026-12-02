using System.IO;
using System.Runtime.InteropServices;
using Verti.Native;

namespace Verti.Services;

/// <summary>
/// Samples CPU, RAM and fixed-disk usage with plain Win32 calls (no extra packages).
/// TODO: GPU load and temperatures via LibreHardwareMonitorLib.
/// </summary>
public sealed class SystemStatsService
{
    private ulong _prevIdle, _prevTotal;

    public object Sample() => new
    {
        machine = Environment.MachineName,
        cpu = CpuPercent(),
        ram = Ram(),
        disks = Disks(),
    };

    private double CpuPercent()
    {
        if (!Win32.GetSystemTimes(out var idle, out var kernel, out var user)) return 0;
        ulong idleNow = idle.Value;
        ulong totalNow = kernel.Value + user.Value; // kernel time includes idle time
        ulong dIdle = idleNow - _prevIdle;
        ulong dTotal = totalNow - _prevTotal;
        _prevIdle = idleNow;
        _prevTotal = totalNow;
        return dTotal == 0 ? 0 : Math.Round(100.0 * (dTotal - dIdle) / dTotal, 1);
    }

    private static object Ram()
    {
        var m = new Win32.MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<Win32.MEMORYSTATUSEX>() };
        Win32.GlobalMemoryStatusEx(ref m);
        return new { usedGb = Gb(m.ullTotalPhys - m.ullAvailPhys), totalGb = Gb(m.ullTotalPhys) };
    }

    private static object[] Disks() => DriveInfo.GetDrives()
        .Where(d => d.IsReady && d.DriveType == DriveType.Fixed)
        .Select(d => (object)new
        {
            name = d.Name.TrimEnd('\\'),
            usedGb = Gb(d.TotalSize - d.AvailableFreeSpace),
            totalGb = Gb(d.TotalSize),
        })
        .ToArray();

    private static double Gb(double bytes) => Math.Round(bytes / 1_073_741_824.0, 1);
}
