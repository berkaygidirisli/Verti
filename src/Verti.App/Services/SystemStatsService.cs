using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using LibreHardwareMonitor.Hardware;
using Verti.Native;

namespace Verti.Services;

/// <summary>
/// Samples CPU, RAM and fixed-disk usage with plain Win32 calls, and GPU load and temperatures with
/// LibreHardwareMonitorLib. Without admin rights (Verti starts without them) only the GPU is readable, through its
/// driver; CPU temperature needs LibreHardwareMonitor's kernel driver and admin, so it is usually null. Also the
/// processes using the most CPU since the last sample.
/// </summary>
public sealed class SystemStatsService
{
    private ulong _prevIdle, _prevTotal;
    private Dictionary<int, TimeSpan> _prevProcessCpu = [];
    private long _prevProcessStamp;
    private volatile Computer? _sensors; // opened in the background: it takes a moment

    public SystemStatsService() => Task.Run(() =>
    {
        try
        {
            var pc = new Computer { IsCpuEnabled = true, IsGpuEnabled = true };
            pc.Open();
            _sensors = pc;
        }
        catch (Exception ex) { DebugLog.Write($"hardware sensors unavailable: {ex.Message}"); }
    });

    public object Sample()
    {
        var (cpuTemp, gpu) = Sensors();
        return new
        {
            machine = Environment.MachineName,
            cpu = CpuPercent(),
            cpuTemp,
            gpu,
            ram = Ram(),
            disks = Disks(),
            processes = TopProcesses(),
        };
    }

    /// <summary>CPU temperature (°C or null) and the main GPU as { name, load, temp } (null if none).</summary>
    private (double? CpuTemp, object? Gpu) Sensors()
    {
        if (_sensors is not { } pc) return (null, null);
        try
        {
            double? cpuTemp = null;
            if (pc.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.Cpu) is { } cpu)
            {
                cpu.Update();
                cpuTemp = Value(cpu, SensorType.Temperature, "CPU Package") ?? Value(cpu, SensorType.Temperature, "Core Average");
            }

            // A graphics card before the processor's built-in graphics.
            var gpu = pc.Hardware.Where(h => h.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel)
                .OrderBy(h => h.HardwareType == HardwareType.GpuIntel).FirstOrDefault();
            if (gpu is null) return (cpuTemp, null);
            gpu.Update();
            return (cpuTemp, new
            {
                name = gpu.Name,
                load = Value(gpu, SensorType.Load, "GPU Core") ?? Value(gpu, SensorType.Load, "D3D 3D") ?? 0,
                temp = Value(gpu, SensorType.Temperature, "GPU Core"),
            });
        }
        catch (Exception ex)
        {
            DebugLog.Write($"hardware sensor read failed: {ex.Message}");
            return (null, null);
        }
    }

    private static double? Value(IHardware h, SensorType type, string name) =>
        h.Sensors.FirstOrDefault(s => s.SensorType == type && s.Name == name)?.Value is float v ? Math.Round(v, 1) : null;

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

    /// <summary>
    /// The eight programs (the card lists as many as it has room for) using the most CPU since the last sample, as { name, cpu } with cpu in % of the whole CPU
    /// (like Task Manager). Processes of the same program (chrome, msedgewebview2…) count together.
    /// </summary>
    private object[] TopProcesses()
    {
        var now = Stopwatch.GetTimestamp();
        var budget = Stopwatch.GetElapsedTime(_prevProcessStamp, now).TotalMilliseconds * Environment.ProcessorCount;
        var cpu = new Dictionary<int, TimeSpan>();
        var byName = new Dictionary<string, double>();
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    var used = p.TotalProcessorTime;
                    cpu[p.Id] = used;
                    if (_prevProcessCpu.TryGetValue(p.Id, out var before) && used >= before) // a reused id would go backwards
                        byName[p.ProcessName] = byName.GetValueOrDefault(p.ProcessName) + (used - before).TotalMilliseconds;
                }
                catch (Exception ex) when (ex is Win32Exception or InvalidOperationException) { } // system processes need admin; or it just ended
            }
        }
        var first = _prevProcessStamp == 0;
        _prevProcessCpu = cpu;
        _prevProcessStamp = now;
        if (first) return [];
        return byName.Where(x => x.Value > 0 && x.Key != "Idle").OrderByDescending(x => x.Value).Take(8)
            .Select(x => (object)new { name = x.Key, cpu = Math.Round(100 * x.Value / budget, 1) }).ToArray();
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
