using System.Runtime.InteropServices;
using System.Windows.Interop;
using Microsoft.Win32;

namespace Verti.Desktop;

/// <summary>
/// Two-finger scrolling on a precision touchpad, for Verti as wallpaper. Windows doesn't send a touchpad's scroll
/// through the low-level mouse hook (<see cref="DesktopMouseWatcher"/>): it gives it only to the window under the
/// pointer, which on the wallpaper is the icon layer. So Verti reads the touchpad itself, as raw input (the HID
/// digitizer reports, in the background: RIDEV_INPUTSINK), follows the fingers, and while exactly two move it reports
/// their movement as wheel turns (<c>onScroll(delta, horizontal)</c>, Windows' units: 120 a notch, + = up or right),
/// along one axis per gesture and in the direction Windows' touchpad setting gives. No inertia.
/// </summary>
internal sealed class TouchpadScroll : IDisposable
{
    private const ushort Digitizer = 0x0D, Generic = 0x01;
    private const ushort TouchPad = 0x05, TipSwitch = 0x42, ContactId = 0x51, ContactCount = 0x54, X = 0x30, Y = 0x31;
    private const int WM_INPUT = 0x00FF, RID_INPUT = 0x10000003, RIDI_PREPARSEDDATA = 0x20000005, RIM_TYPEHID = 2;
    private const int HidP_Input = 0, HIDP_STATUS_SUCCESS = 0x00110000;
    // Wheel units for a slide across the whole pad: a full-height slide scrolls about 800 CSS px (120 units = 100 px).
    private const double UnitsPerPad = 960;

    private readonly Action<int, bool> _onScroll;
    private readonly HwndSource _window;
    private readonly Dictionary<IntPtr, Device?> _devices = [];
    private readonly Dictionary<uint, (int X, int Y)> _fingers = []; // contact id → where it was last
    private int _count; // fingers on the pad, from the frame's first report
    private int _left; // of those, how many the frame's reports have still to bring
    private bool _natural; // Windows' scroll direction, read as a gesture starts
    private long _lastAt;
    private double _sumX, _sumY; // this gesture's movement so far, in pads
    private bool? _horizontal; // this gesture's axis, once it has moved enough to tell
    private double _rest; // movement not yet sent (less than one unit)

    public TouchpadScroll(Action<int, bool> onScroll)
    {
        _onScroll = onScroll;
        _window = new HwndSource(new HwndSourceParameters("VertiTouchpad") { ParentWindow = new IntPtr(-3), WindowStyle = 0 }); // message-only
        _window.AddHook(WndProc);
        var device = new RAWINPUTDEVICE { UsagePage = Digitizer, Usage = TouchPad, Flags = 0x100 /* RIDEV_INPUTSINK */, Target = _window.Handle };
        if (!RegisterRawInputDevices([device], 1, (uint)Marshal.SizeOf<RAWINPUTDEVICE>()))
            Services.DebugLog.Write($"touchpad raw input failed ({Marshal.GetLastWin32Error()})");
    }

    /// <summary>The direction Windows scrolls in (Settings → Touchpad → Scroll direction): 0 = "Down motion scrolls up".</summary>
    private static bool Natural()
    {
        using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\PrecisionTouchPad");
        return key?.GetValue("ScrollDirection") is not int v || v == 0;
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_INPUT)
        {
            try { Read(lParam); }
            catch (Exception ex) { Services.DebugLog.Write($"touchpad: {ex.Message}"); }
        }
        return IntPtr.Zero;
    }

    private void Read(IntPtr handle)
    {
        var headerSize = (uint)Marshal.SizeOf<RAWINPUTHEADER>();
        uint size = 0;
        GetRawInputData(handle, RID_INPUT, IntPtr.Zero, ref size, headerSize);
        if (size == 0) return;
        var buffer = Marshal.AllocHGlobal((int)size);
        try
        {
            if (GetRawInputData(handle, RID_INPUT, buffer, ref size, headerSize) != size) return;
            var header = Marshal.PtrToStructure<RAWINPUTHEADER>(buffer);
            if (header.Type != RIM_TYPEHID || DeviceOf(header.Device) is not { } device) return;
            // RAWHID: report size, report count, then the reports.
            var reportSize = Marshal.ReadInt32(buffer, (int)headerSize);
            var reports = Marshal.ReadInt32(buffer, (int)headerSize + 4);
            var report = new byte[reportSize];
            for (var n = 0; n < reports; n++)
            {
                Marshal.Copy(buffer + (int)headerSize + 8 + n * reportSize, report, 0, reportSize);
                Report(device, report);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    /// <summary>One report: a frame's fingers, or (in hybrid mode) some of them, each in its own link collection.</summary>
    private void Report(Device device, byte[] report)
    {
        var now = Environment.TickCount64;
        if (now - _lastAt > 150) End(); // the fingers left a while ago
        _lastAt = now;
        var len = (uint)report.Length;
        if (Value(device, Digitizer, device.CountLink, ContactCount, report) is { } count && count > 0)
        {
            if (count != _count) End(); // another finger: another gesture
            _count = _left = (int)count;
        }
        double dx = 0, dy = 0;
        // A report has a slot per finger it can carry; only the first of them hold fingers (the rest are padding).
        foreach (var link in device.Fingers)
        {
            if (_left == 0) break;
            _left--;
            if (Value(device, Generic, link, X, report) is not { } x || Value(device, Generic, link, Y, report) is not { } y) continue;
            var id = Value(device, Digitizer, link, ContactId, report) ?? link;
            var usages = new ushort[16];
            var n = (uint)usages.Length;
            var tip = HidP_GetUsages(HidP_Input, Digitizer, link, usages, ref n, device.Data, report, len) == HIDP_STATUS_SUCCESS
                && usages.Take((int)n).Contains(TipSwitch);
            if (!tip)
            {
                _fingers.Remove(id);
                continue;
            }
            if (_fingers.TryGetValue(id, out var was))
            {
                dx += (int)x - was.X;
                dy += (int)y - was.Y;
            }
            _fingers[id] = ((int)x, (int)y);
        }
        if (_fingers.Count == 0) _count = 0;
        if (_count != 2) return;
        Move(dx / 2 / device.RangeX, dy / 2 / device.RangeY);
    }

    private void Move(double dx, double dy)
    {
        _sumX += dx;
        _sumY += dy;
        if (_horizontal is null)
        {
            if (Math.Max(Math.Abs(_sumX), Math.Abs(_sumY)) < 0.02) return; // not yet sure which way
            _horizontal = Math.Abs(_sumX) > Math.Abs(_sumY);
            _natural = Natural();
            (dx, dy) = (_sumX, _sumY); // what moved so far counts
        }
        // Natural: content follows the fingers. Fingers up (y falls) scroll down (a wheel turned down, delta < 0);
        // fingers left (x falls) go right (delta > 0, the next page).
        var sign = _natural ? 1 : -1;
        _rest += (_horizontal == true ? -dx : dy) * sign * UnitsPerPad;
        var delta = (int)Math.Truncate(_rest);
        if (delta == 0) return;
        _rest -= delta;
        _onScroll(delta, _horizontal == true);
    }

    private void End()
    {
        _fingers.Clear();
        (_count, _left, _sumX, _sumY, _horizontal, _rest) = (0, 0, 0, 0, null, 0);
    }

    private static uint? Value(Device device, ushort page, ushort link, ushort usage, byte[] report) =>
        HidP_GetUsageValue(HidP_Input, page, link, usage, out var value, device.Data, report, (uint)report.Length) == HIDP_STATUS_SUCCESS ? value : null;

    /// <summary>A touchpad's HID description: which link collections hold a finger, and its X and Y ranges.</summary>
    private sealed record Device(IntPtr Data, ushort[] Fingers, ushort CountLink, double RangeX, double RangeY);

    private Device? DeviceOf(IntPtr handle)
    {
        if (_devices.TryGetValue(handle, out var known)) return known;
        Device? device = null;
        uint size = 0;
        GetRawInputDeviceInfo(handle, RIDI_PREPARSEDDATA, IntPtr.Zero, ref size);
        if (size > 0)
        {
            var data = Marshal.AllocHGlobal((int)size); // kept for the device's reports; freed in Dispose
            if (GetRawInputDeviceInfo(handle, RIDI_PREPARSEDDATA, data, ref size) == size && HidP_GetCaps(data, out var caps) == HIDP_STATUS_SUCCESS)
            {
                var n = caps.NumberInputValueCaps;
                var buffer = new byte[n * 72]; // HIDP_VALUE_CAPS
                if (HidP_GetValueCaps(HidP_Input, buffer, ref n, data) == HIDP_STATUS_SUCCESS)
                {
                    var values = Enumerable.Range(0, n).Select((i) => new
                    {
                        Page = BitConverter.ToUInt16(buffer, i * 72),
                        Link = BitConverter.ToUInt16(buffer, i * 72 + 6),
                        IsRange = buffer[i * 72 + 12] != 0,
                        Min = BitConverter.ToInt32(buffer, i * 72 + 40),
                        Max = BitConverter.ToInt32(buffer, i * 72 + 44),
                        Usage = BitConverter.ToUInt16(buffer, i * 72 + 56), // Range.UsageMin or NotRange.Usage
                    }).ToList();
                    var xs = values.Where((v) => v.Page == Generic && v.Usage == X).ToList();
                    var ys = values.Where((v) => v.Page == Generic && v.Usage == Y).ToList();
                    var fingers = xs.Select((v) => v.Link).Intersect(ys.Select((v) => v.Link)).ToArray();
                    var count = values.FirstOrDefault((v) => v.Page == Digitizer && v.Usage == ContactCount);
                    if (fingers.Length > 0 && count is not null && xs[0].Max > xs[0].Min && ys[0].Max > ys[0].Min)
                        device = new Device(data, fingers, count.Link, xs[0].Max - xs[0].Min, ys[0].Max - ys[0].Min);
                }
            }
            if (device is null) Marshal.FreeHGlobal(data);
        }
        Services.DebugLog.Write(device is null ? "touchpad: a HID device without fingers" : $"touchpad: {device.Fingers.Length} finger slots");
        _devices[handle] = device;
        return device;
    }

    public void Dispose()
    {
        _window.Dispose();
        foreach (var device in _devices.Values) if (device is not null) Marshal.FreeHGlobal(device.Data);
        _devices.Clear();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTDEVICE { public ushort UsagePage; public ushort Usage; public uint Flags; public IntPtr Target; }

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTHEADER { public uint Type; public uint Size; public IntPtr Device; public IntPtr WParam; }

    [StructLayout(LayoutKind.Sequential)]
    private struct HIDP_CAPS
    {
        public ushort Usage, UsagePage, InputReportByteLength, OutputReportByteLength, FeatureReportByteLength;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)] public ushort[] Reserved;
        public ushort NumberLinkCollectionNodes, NumberInputButtonCaps, NumberInputValueCaps, NumberInputDataIndices,
            NumberOutputButtonCaps, NumberOutputValueCaps, NumberOutputDataIndices,
            NumberFeatureButtonCaps, NumberFeatureValueCaps, NumberFeatureDataIndices;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices, uint count, uint size);
    [DllImport("user32.dll")]
    private static extern uint GetRawInputData(IntPtr handle, uint command, IntPtr data, ref uint size, uint headerSize);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern uint GetRawInputDeviceInfo(IntPtr device, uint command, IntPtr data, ref uint size);
    [DllImport("hid.dll")]
    private static extern int HidP_GetCaps(IntPtr data, out HIDP_CAPS caps);
    [DllImport("hid.dll")]
    private static extern int HidP_GetValueCaps(int type, [Out] byte[] caps, ref ushort length, IntPtr data);
    [DllImport("hid.dll")]
    private static extern int HidP_GetUsageValue(int type, ushort page, ushort link, ushort usage, out uint value, IntPtr data, byte[] report, uint length);
    [DllImport("hid.dll")]
    private static extern int HidP_GetUsages(int type, ushort page, ushort link, [Out] ushort[] usages, ref uint length, IntPtr data, byte[] report, uint length2);
}
