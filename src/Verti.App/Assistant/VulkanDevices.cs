using System.Runtime.InteropServices;

namespace Verti.Assistant;

/// <summary>
/// Which Vulkan device the models should run on. whisper.cpp (and llama.cpp) take device 0, and on a laptop that is often
/// the processor's own graphics (here Intel's, listed before the RTX 4070): Whisper took 8 s there for what the RTX does
/// in 0.25 s. So the first discrete graphics card is picked, by its index in Vulkan's list, the order ggml numbers them in.
/// </summary>
public static class VulkanDevices
{
    private static int? _best;

    /// <summary>The index of the first discrete GPU, else 0 (also when Vulkan isn't there).</summary>
    public static int Best() => _best ??= Find();

    private static int Find()
    {
        try
        {
            var info = new VkInstanceCreateInfo { SType = 1 }; // VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO
            if (vkCreateInstance(ref info, IntPtr.Zero, out var instance) != 0) return 0;
            try
            {
                uint count = 0;
                if (vkEnumeratePhysicalDevices(instance, ref count, null) != 0 || count == 0) return 0;
                var devices = new IntPtr[count];
                if (vkEnumeratePhysicalDevices(instance, ref count, devices) != 0) return 0;
                var props = Marshal.AllocHGlobal(4096); // VkPhysicalDeviceProperties is under 1 KB
                try
                {
                    for (var i = 0; i < (int)count; i++)
                    {
                        vkGetPhysicalDeviceProperties(devices[i], props);
                        // apiVersion, driverVersion, vendorID, deviceID, then deviceType (2 = discrete) and the name.
                        if (Marshal.ReadInt32(props, 16) != 2) continue;
                        Verti.Services.DebugLog.Write($"vulkan: device {i}, {Marshal.PtrToStringUTF8(props + 20)}");
                        return i;
                    }
                    return 0;
                }
                finally { Marshal.FreeHGlobal(props); }
            }
            finally { vkDestroyInstance(instance, IntPtr.Zero); }
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
            return 0;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct VkInstanceCreateInfo
    {
        public uint SType;
        public IntPtr Next;
        public uint Flags;
        public IntPtr ApplicationInfo;
        public uint EnabledLayerCount;
        public IntPtr EnabledLayerNames;
        public uint EnabledExtensionCount;
        public IntPtr EnabledExtensionNames;
    }

    [DllImport("vulkan-1.dll")]
    private static extern int vkCreateInstance(ref VkInstanceCreateInfo info, IntPtr allocator, out IntPtr instance);
    [DllImport("vulkan-1.dll")]
    private static extern void vkDestroyInstance(IntPtr instance, IntPtr allocator);
    [DllImport("vulkan-1.dll")]
    private static extern int vkEnumeratePhysicalDevices(IntPtr instance, ref uint count, [Out] IntPtr[]? devices);
    [DllImport("vulkan-1.dll")]
    private static extern void vkGetPhysicalDeviceProperties(IntPtr device, IntPtr properties);
}
