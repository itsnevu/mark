# overlay.ps1 - mark sebagai teks melayang di desktop (WinForms + WebView2).
# Pemakaian:  npm run overlay   (server harus jalan: npm start)
# File ini sengaja ASCII-only: PowerShell 5.1 membaca .ps1 tanpa BOM sebagai ANSI.

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here -Parent
$lib = Join-Path $here 'lib'
$port = if ($env:PORT) { $env:PORT } else { '7777' }
$base = "http://127.0.0.1:$port/"
$bootstrapper = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703'

Add-Type -AssemblyName System.Windows.Forms, System.Drawing

function Show-Fatal([string]$msg) {
  [Console]::Error.WriteLine($msg)
  [void][System.Windows.Forms.MessageBox]::Show($msg, 'mark overlay', 'OK', 'Error')
}

$source = @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Mark
{
    public static class Native
    {
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        public static void EnableDpi()
        {
            try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
            try { SetProcessDPIAware(); } catch (EntryPointNotFoundException) { }
        }
    }

    public class OverlayForm : Form
    {
        [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
        [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        const int WM_HOTKEY = 0x0312;
        const int WS_EX_TOOLWINDOW = 0x80;
        const uint MOD_ALT = 0x1, MOD_CONTROL = 0x2, MOD_NOREPEAT = 0x4000;
        const int HK_PIN = 1, HK_HIDE = 2, HK_PLUS = 3, HK_ADD = 4, HK_MINUS = 5, HK_SUB = 6, HK_RELOAD = 7;
        static readonly Color KEY = Color.FromArgb(1, 1, 1);

        readonly string baseUrl, pageUrl, stateFile;
        readonly WebView2 web;
        readonly ContextMenuStrip menu;
        readonly ToolStripMenuItem pinItem;
        readonly ToolStripMenuItem opacityItem;
        readonly Timer retryTimer;
        readonly Size baseSize;
        readonly int margin;

        int opacityPct = 100;
        bool dragging, ready, probing;
        Point dragCursor, dragForm;
        public string HotkeyWarnings = "";

        public OverlayForm(string baseUrl, string root)
        {
            this.baseUrl = baseUrl;
            this.pageUrl = baseUrl + "?embed=1";
            string cacheDir = Path.Combine(root, ".cache");
            Directory.CreateDirectory(cacheDir);
            stateFile = Path.Combine(cacheDir, "overlay.json");

            float scale;
            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
            baseSize = new Size((int)(520 * scale), (int)(120 * scale));
            margin = (int)(24 * scale);

            Text = "mark overlay";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            ShowIcon = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            TopMost = false;
            BackColor = KEY;
            TransparencyKey = KEY;
            Size = baseSize;
            Location = DefaultLocation();

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = Color.Transparent;
            web.CreationProperties = new CoreWebView2CreationProperties();
            web.CreationProperties.UserDataFolder = Path.Combine(cacheDir, "webview2");
            Controls.Add(web);

            menu = new ContextMenuStrip();
            pinItem = new ToolStripMenuItem("Always on top", null, delegate { TogglePin(); });
            pinItem.ShortcutKeyDisplayString = "Ctrl+Alt+P";
            opacityItem = new ToolStripMenuItem("Opacity");
            for (int p = 100; p >= 30; p -= 10)
            {
                int value = p;
                opacityItem.DropDownItems.Add(new ToolStripMenuItem(p + "%", null, delegate { SetOpacity(value); }));
            }
            ToolStripMenuItem reloadItem = new ToolStripMenuItem("Reload", null, delegate { Reload(); });
            reloadItem.ShortcutKeyDisplayString = "Ctrl+Alt+R";
            menu.Items.Add(pinItem);
            menu.Items.Add(opacityItem);
            menu.Items.Add(reloadItem);
            menu.Items.Add(new ToolStripMenuItem("Reset position", null, delegate { Location = DefaultLocation(); SaveState(); }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Quit", null, delegate { Close(); }));
            menu.Opening += delegate
            {
                pinItem.Checked = TopMost;
                foreach (ToolStripMenuItem it in opacityItem.DropDownItems)
                    it.Checked = it.Text == opacityPct + "%";
            };

            retryTimer = new Timer();
            retryTimer.Interval = 5000;
            retryTimer.Tick += async delegate { await RetryServer(); };

            LoadState();
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW; // tanpa taskbar, tanpa Alt+Tab
                return cp;
            }
        }

        Point DefaultLocation()
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            return new Point(wa.Right - Width - margin, wa.Top + margin);
        }

        void ClampToScreen()
        {
            Rectangle wa = Screen.FromRectangle(Bounds).WorkingArea;
            int x = Math.Max(wa.Left, Math.Min(Left, wa.Right - Width));
            int y = Math.Max(wa.Top, Math.Min(Top, wa.Bottom - Height));
            Location = new Point(x, y);
        }

        void LoadState()
        {
            try
            {
                if (!File.Exists(stateFile)) return;
                string json = File.ReadAllText(stateFile);
                Match mx = Regex.Match(json, "\"x\"\\s*:\\s*(-?\\d+)");
                Match my = Regex.Match(json, "\"y\"\\s*:\\s*(-?\\d+)");
                Match mo = Regex.Match(json, "\"opacity\"\\s*:\\s*(\\d+)");
                if (mx.Success && my.Success)
                    Location = new Point(int.Parse(mx.Groups[1].Value), int.Parse(my.Groups[1].Value));
                if (mo.Success) SetOpacity(int.Parse(mo.Groups[1].Value), false);
            }
            catch (Exception) { Location = DefaultLocation(); }
            ClampToScreen();
        }

        void SaveState()
        {
            try
            {
                string json = string.Format(CultureInfo.InvariantCulture,
                    "{{\"x\":{0},\"y\":{1},\"opacity\":{2}}}\n", Left, Top, opacityPct);
                File.WriteAllText(stateFile, json);
            }
            catch (Exception) { }
        }

        void TogglePin() { TopMost = !TopMost; }

        void ToggleHidden()
        {
            if (Visible) Hide(); else Show();
        }

        void SetOpacity(int pct) { SetOpacity(pct, true); }

        void SetOpacity(int pct, bool save)
        {
            opacityPct = Math.Max(30, Math.Min(100, pct));
            Opacity = opacityPct / 100.0;
            if (save) SaveState();
        }

        void Reload()
        {
            if (!ready) return;
            retryTimer.Stop();
            web.CoreWebView2.Navigate(pageUrl);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            uint mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
            Register(HK_PIN, mods, 0x50, "Ctrl+Alt+P");
            Register(HK_HIDE, mods, 0x48, "Ctrl+Alt+H");
            Register(HK_PLUS, mods, 0xBB, "Ctrl+Alt+Plus");
            Register(HK_ADD, mods, 0x6B, "Ctrl+Alt+NumPad+");
            Register(HK_MINUS, mods, 0xBD, "Ctrl+Alt+Minus");
            Register(HK_SUB, mods, 0x6D, "Ctrl+Alt+NumPad-");
            Register(HK_RELOAD, mods, 0x52, "Ctrl+Alt+R");
        }

        void Register(int id, uint mods, uint vk, string name)
        {
            if (!RegisterHotKey(Handle, id, mods, vk))
                HotkeyWarnings += name + " is already taken by another app\n";
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY)
            {
                switch (m.WParam.ToInt32())
                {
                    case HK_PIN: TogglePin(); break;
                    case HK_HIDE: ToggleHidden(); break;
                    case HK_PLUS: case HK_ADD: SetOpacity(opacityPct + 10); break;
                    case HK_MINUS: case HK_SUB: SetOpacity(opacityPct - 10); break;
                    case HK_RELOAD: Reload(); break;
                }
                return;
            }
            base.WndProc(ref m);
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            try
            {
                await web.EnsureCoreWebView2Async();
            }
            catch (WebView2RuntimeNotFoundException)
            {
                MessageBox.Show("WebView2 Runtime is not installed.\nDownload: https://go.microsoft.com/fwlink/p/?LinkId=2124703",
                    "mark overlay", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }
            catch (Exception ex)
            {
                MessageBox.Show("Failed to create WebView2:\n" + ex.Message, "mark overlay",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }

            CoreWebView2Settings s = web.CoreWebView2.Settings;
            s.AreDefaultContextMenusEnabled = false;
            s.AreDevToolsEnabled = false;
            s.IsStatusBarEnabled = false;
            s.IsZoomControlEnabled = false;
            s.AreBrowserAcceleratorKeysEnabled = false;
            web.CoreWebView2.NewWindowRequested += delegate(object o, CoreWebView2NewWindowRequestedEventArgs a) { a.Handled = true; };
            web.CoreWebView2.WebMessageReceived += OnWebMessage;
            web.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            ready = true;

            // Tunggu server hidup dulu (poll 500ms, maks 30 detik) supaya tidak membuka halaman error.
            Stopwatch sw = Stopwatch.StartNew();
            bool up = false;
            while (sw.ElapsedMilliseconds < 30000)
            {
                if (await ProbeAsync()) { up = true; break; }
                await Task.Delay(500);
            }
            if (up) web.CoreWebView2.Navigate(pageUrl);
            else ShowOffline();
        }

        Task<bool> ProbeAsync()
        {
            string target = baseUrl + "api/catalog";
            return Task.Run(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(target);
                    req.Proxy = null;
                    req.Timeout = 1500;
                    using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                        return (int)res.StatusCode < 500;
                }
                catch (Exception) { return false; }
            });
        }

        async Task RetryServer()
        {
            if (probing) return;
            probing = true;
            try
            {
                if (await ProbeAsync())
                {
                    retryTimer.Stop();
                    web.CoreWebView2.Navigate(pageUrl);
                }
            }
            finally { probing = false; }
        }

        void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
            ShowOffline();
        }

        void ShowOffline()
        {
            web.CoreWebView2.NavigateToString(OfflineHtml);
            retryTimer.Start();
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string src = e.Source ?? "";
            if (src.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !src.StartsWith(baseUrl, StringComparison.OrdinalIgnoreCase))
                return;

            string json = e.WebMessageAsJson ?? "";
            Match mt = Regex.Match(json, "\"type\"\\s*:\\s*\"(\\w+)\"");
            if (!mt.Success) return;

            switch (mt.Groups[1].Value)
            {
                case "dragStart":
                    dragging = true;
                    dragCursor = Cursor.Position;
                    dragForm = Location;
                    break;
                case "drag":
                    if (!dragging) break;
                    Point c = Cursor.Position;
                    Location = new Point(dragForm.X + c.X - dragCursor.X, dragForm.Y + c.Y - dragCursor.Y);
                    break;
                case "dragEnd":
                    if (!dragging) break;
                    dragging = false;
                    ClampToScreen();
                    SaveState();
                    break;
                case "opacity":
                    // Dari config.json (lewat halaman). Tidak ditulis ke overlay.json;
                    // hotkey Ctrl+Alt+Plus/Minus tetap bisa menggeser dari nilai ini.
                    Match mv = Regex.Match(json, "\"value\"\\s*:\\s*([0-9.]+)");
                    double v;
                    if (mv.Success && double.TryParse(mv.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v))
                        SetOpacity((int)Math.Round(v * 100), false);
                    break;
                case "menu":
                    menu.Show(Cursor.Position);
                    break;
                case "expand":
                    if (Regex.IsMatch(json, "\"on\"\\s*:\\s*true")) Activate();
                    break;
                case "size":
                    // Page height in CSS px; scale to device pixels like the base size.
                    Match mh = Regex.Match(json, "\"height\"\\s*:\\s*([0-9.]+)");
                    double h;
                    if (dragging || !mh.Success || !double.TryParse(mh.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out h)) break;
                    int px = (int)Math.Ceiling(h * baseSize.Width / 520.0);
                    Size = new Size(baseSize.Width, Math.Max(32, Math.Min(px, Screen.FromRectangle(Bounds).WorkingArea.Height)));
                    ClampToScreen();
                    break;
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            retryTimer.Stop();
            SaveState();
            for (int id = HK_PIN; id <= HK_RELOAD; id++) UnregisterHotKey(Handle, id);
            base.OnFormClosing(e);
        }

        const string OfflineHtml = @"<!doctype html><html><head><meta charset='utf-8'><style>
html,body{margin:0;background:transparent;overflow:hidden}
body{padding:6px;text-align:right;user-select:none}
#t{display:inline-block;padding:4px 8px;font:12px 'Cascadia Mono',Consolas,monospace;color:#fff;text-shadow:0 1px 2px #000;cursor:grab}
</style></head><body><span id='t'>offline</span><script>
var w=window.chrome&&window.chrome.webview,t=document.getElementById('t');
function p(m){if(w)w.postMessage(m)}
t.addEventListener('pointerdown',function(e){if(e.button!==0)return;t.setPointerCapture(e.pointerId);p({type:'dragStart',screenX:e.screenX,screenY:e.screenY})});
t.addEventListener('pointermove',function(e){if(t.hasPointerCapture(e.pointerId))p({type:'drag',screenX:e.screenX,screenY:e.screenY})});
t.addEventListener('pointerup',function(e){if(t.hasPointerCapture(e.pointerId)){t.releasePointerCapture(e.pointerId);p({type:'dragEnd'})}});
addEventListener('contextmenu',function(e){e.preventDefault();p({type:'menu'})});
</script></body></html>";
    }
}
'@

$mutex = $null
try {
  $created = $false
  $mutex = New-Object System.Threading.Mutex($true, 'Local\mark-overlay', [ref]$created)
  if (-not $created) {
    Write-Host 'overlay is already running.'
    exit 0
  }

  $core = Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'
  $winforms = Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll'
  $loader = Join-Path $lib 'WebView2Loader.dll'
  if (-not ((Test-Path $core) -and (Test-Path $winforms) -and (Test-Path $loader))) {
    Write-Host 'WebView2 DLLs missing, running fetch-webview2.ps1...'
    & (Join-Path $here 'fetch-webview2.ps1')
    if (-not (Test-Path $loader)) { throw 'Could not fetch WebView2 DLLs. Run desktop/fetch-webview2.ps1 manually.' }
  }

  [void][Reflection.Assembly]::LoadFrom($core)
  [void][Reflection.Assembly]::LoadFrom($winforms)
  [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::SetLoaderDllFolderPath($lib)

  $runtime = $null
  try { $runtime = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::GetAvailableBrowserVersionString() } catch { }
  if (-not $runtime) {
    Show-Fatal "WebView2 Runtime is not installed.`nDownload the Evergreen Bootstrapper:`n$bootstrapper"
    exit 1
  }

  Add-Type -TypeDefinition $source -ReferencedAssemblies @('System.Windows.Forms', 'System.Drawing', $core, $winforms)

  [Mark.Native]::EnableDpi()
  [System.Windows.Forms.Application]::EnableVisualStyles()

  $form = New-Object Mark.OverlayForm($base, $root)
  $form.add_Shown({
    if ($form.HotkeyWarnings) { Write-Warning ("Some hotkeys could not be registered:`n" + $form.HotkeyWarnings) }
  })
  Write-Host "mark overlay -> ${base}?embed=1  (WebView2 $runtime)"
  Write-Host 'Ctrl+Alt+P pin | Ctrl+Alt+H hide | Ctrl+Alt+Plus/Minus opacity | Ctrl+Alt+R reload | right-click = menu'
  [System.Windows.Forms.Application]::Run($form)
}
catch {
  Show-Fatal ("mark overlay failed to start:`n" + $_.Exception.Message)
  exit 1
}
finally {
  if ($mutex) { try { $mutex.ReleaseMutex() } catch { } ; $mutex.Dispose() }
}
