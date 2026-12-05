using System.Drawing;
using System.Drawing.Drawing2D;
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

        _icon = new NotifyIcon { Icon = DrawIcon(), Text = "Verti", ContextMenuStrip = menu, Visible = true };
        _icon.DoubleClick += (_, _) => openSettings();
    }

    /// <summary>A Windows notification from Verti's icon.</summary>
    public void Notify(string title, string text) => _icon.ShowBalloonTip(10_000, title, text, ToolTipIcon.None);

    public void SetHotkey(string hotkey) => _edit.Text = Strings.T("Edit layout ({0})", hotkey);

    // shortcut: icon drawn in code (Cream accent circle with a V); swap for a designed .ico when there is one.
    private static Icon DrawIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            using var accent = new SolidBrush(Color.FromArgb(0x85, 0x68, 0x3F));
            g.FillEllipse(accent, 1, 1, 30, 30);
            using var font = new Font("Segoe UI", 17, System.Drawing.FontStyle.Bold, GraphicsUnit.Pixel);
            using var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString("V", font, Brushes.White, new RectangleF(0, 1, 32, 32), format);
        }
        return Icon.FromHandle(bmp.GetHicon()); // one icon for the app's lifetime, so the handle isn't freed
    }

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
    }
}
