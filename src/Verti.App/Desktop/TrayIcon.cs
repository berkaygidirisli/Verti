using System.Drawing;
using System.Windows.Forms;
using Verti.Services;

namespace Verti.Desktop;

/// <summary>Notification-area icon: Edit layout, Settings, Quit. Double-click opens Settings.</summary>
internal sealed class TrayIcon : IDisposable
{
    private readonly NotifyIcon _icon;
    private readonly ToolStripItem _edit;

    public TrayIcon(string hotkey, Action editLayout, Action openSettings, Action quit)
    {
        var menu = new ContextMenuStrip();
        _edit = menu.Items.Add("", null, (_, _) => editLayout());
        SetHotkey(hotkey);
        menu.Items.Add(Strings.T("Settings"), null, (_, _) => openSettings());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(Strings.T("Quit Verti"), null, (_, _) => quit());

        _icon = new NotifyIcon { Icon = LoadIcon(), Text = "Verti", ContextMenuStrip = menu, Visible = true };
        _icon.DoubleClick += (_, _) => openSettings();
    }

    /// <summary>A Windows notification from Verti's icon.</summary>
    public void Notify(string title, string text) => _icon.ShowBalloonTip(10_000, title, text, ToolTipIcon.None);

    public void SetHotkey(string hotkey) => _edit.Text = Strings.T("Edit layout ({0})", hotkey);

    /// <summary>Verti's logo (Assets/verti.ico) at the notification area's size for this screen's scaling.</summary>
    private static Icon LoadIcon()
    {
        using var stream = typeof(TrayIcon).Assembly.GetManifestResourceStream("Verti.verti.ico")
            ?? throw new InvalidOperationException("The logo isn't built into Verti.");
        return new Icon(stream, SystemInformation.SmallIconSize);
    }

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Icon?.Dispose();
        _icon.Dispose();
    }
}
