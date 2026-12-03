using System.Windows;
using Verti.Services;

namespace Verti;

public partial class App : Application
{
    private Mutex? _singleInstance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // Only one Verti may run at a time.
        _singleInstance = new Mutex(true, "Verti.SingleInstance", out bool isFirst);
        if (!isFirst)
        {
            Shutdown();
            return;
        }

        var settings = SettingsStore.Load();
        Services.Startup.Refresh();
        new MainWindow(settings).Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
