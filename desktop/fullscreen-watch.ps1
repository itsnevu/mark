# fullscreen-watch.ps1: one long-lived process that watches the foreground window.
# Prints "1 <pid> <exe>" when the foreground window covers its whole monitor
# (or, with -Mode maximized, is maximized), "0" when not. Prints only on change.
# Not fullscreen: windows you cannot see (hidden, or cloaked shell surfaces such as the
# touch keyboard host, which is often the foreground window right after sign-in), and an
# ordinary maximized window. On a monitor without a taskbar a maximized window covers the
# whole monitor too, but it still has its title bar.
# Exits by itself when the parent process (Mark) is gone.
param(
  [ValidateSet('fullscreen', 'maximized')] [string]$Mode = 'fullscreen',
  [int]$ParentPid = 0,
  [int]$PollMs = 700
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MarkFsWatch {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);
  public static bool Seen(IntPtr hWnd) {
    if (!IsWindowVisible(hWnd)) return false;
    int cloaked = 0;
    return DwmGetWindowAttribute(hWnd, 14, out cloaked, 4) != 0 || cloaked == 0; // 14 = DWMWA_CLOAKED
  }
  public static bool HasTitleBar(IntPtr hWnd) { return (GetWindowLong(hWnd, -16) & 0x00C00000) == 0x00C00000; } // GWL_STYLE, WS_CAPTION
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder name, int max);
}
"@

$last = ''
$out = [Console]::Out
while ($true) {
  if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
  $state = '0'
  try {
    $hwnd = [MarkFsWatch]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      $cls = New-Object System.Text.StringBuilder 256
      [void][MarkFsWatch]::GetClassName($hwnd, $cls, 256)
      # The desktop itself and the taskbar are not "apps".
      if ((@('Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd') -notcontains $cls.ToString()) -and [MarkFsWatch]::Seen($hwnd)) {
        $rect = New-Object MarkFsWatch+RECT
        [void][MarkFsWatch]::GetWindowRect($hwnd, [ref]$rect)
        $info = New-Object MarkFsWatch+MONITORINFO
        $info.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($info)
        $mon = [MarkFsWatch]::MonitorFromWindow($hwnd, 2)
        if ([MarkFsWatch]::GetMonitorInfo($mon, [ref]$info)) {
          $m = $info.rcMonitor
          $covers = $rect.Left -le $m.Left -and $rect.Top -le $m.Top -and $rect.Right -ge $m.Right -and $rect.Bottom -ge $m.Bottom
          $zoomed = [MarkFsWatch]::IsZoomed($hwnd)
          $fullscreen = $covers -and -not ($zoomed -and [MarkFsWatch]::HasTitleBar($hwnd))
          $hit = $fullscreen -or ($Mode -eq 'maximized' -and $zoomed)
          if ($hit) {
            $procId = [uint32]0
            [void][MarkFsWatch]::GetWindowThreadProcessId($hwnd, [ref]$procId)
            $exe = ''
            try { $exe = (Get-Process -Id $procId -ErrorAction Stop).ProcessName + '.exe' } catch {}
            # Explorer's own full-screen surfaces (Task View, Alt+Tab, Start) are the shell,
            # not an app. Only a File Explorer window in F11 fullscreen counts.
            if ($exe -ne 'explorer.exe' -or $cls.ToString() -eq 'CabinetWClass') { $state = "1 $procId $exe" }
          }
        }
      }
    }
  } catch {
    $state = '0'
  }
  if ($state -ne $last) {
    $out.WriteLine($state)
    $out.Flush()
    $last = $state
  }
  Start-Sleep -Milliseconds $PollMs
}
