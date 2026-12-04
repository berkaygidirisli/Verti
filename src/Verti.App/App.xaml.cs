using System.Windows;
using Verti.Services;

namespace Verti;

public partial class App : Application
{
    private Mutex? _singleInstance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // A wallpaper should survive a bug: log it and keep running (a UI-thread error, async void ones included).
        DispatcherUnhandledException += (_, args) =>
        {
            ErrorLog.Write(args.Exception);
            args.Handled = true;
        };
        // Other threads can't be kept alive; at least say why Verti closed.
        AppDomain.CurrentDomain.UnhandledException += (_, args) => ErrorLog.Write(args.ExceptionObject);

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

    /// <summary>Starts a fresh Verti and ends this one (after Explorer took the window down).</summary>
    public void Restart()
    {
        _singleInstance?.ReleaseMutex();
        _singleInstance?.Dispose();
        _singleInstance = null;
        System.Diagnostics.Process.Start(Environment.ProcessPath!);
        Shutdown();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
