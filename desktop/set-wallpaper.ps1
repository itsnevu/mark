# set-wallpaper.ps1: per-monitor wallpaper through the IDesktopWallpaper COM API.
#   -Action get                       print "monitorDevicePath|wallpaperPath|x,y,width,height" per monitor (pixels)
#   -Action set -Path <file>          set <file> on every monitor
#   -Action set -Path <file> -Monitor <devicePath>   set it on one monitor
#   -Action map -Map "<devicePath>|<file>*<devicePath>|<file>"   several monitors in one go
param(
  [ValidateSet('get', 'set', 'map')] [string]$Action = 'set',
  [string]$Path = '',
  [string]$Monitor = '',
  [string]$Map = '',
  [switch]$Fill
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMarkDesktopWallpaper {
  void SetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID, [MarshalAs(UnmanagedType.LPWStr)] string wallpaper);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetMonitorDevicePathAt(uint monitorIndex);
  uint GetMonitorDevicePathCount();
  void GetMonitorRECT([MarshalAs(UnmanagedType.LPWStr)] string monitorID, out MarkRect rect);
  void SetBackgroundColor(uint color);
  uint GetBackgroundColor();
  void SetPosition(int position);
  int GetPosition();
}
[StructLayout(LayoutKind.Sequential)]
public struct MarkRect { public int Left, Top, Right, Bottom; }
[ComImport, Guid("C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD")]
public class MarkDesktopWallpaperClass { }
public static class MarkWallpaper {
  static IMarkDesktopWallpaper Dw() { return (IMarkDesktopWallpaper)new MarkDesktopWallpaperClass(); }
  public static string[] Monitors() {
    var dw = Dw();
    uint n = dw.GetMonitorDevicePathCount();
    var list = new string[n];
    for (uint i = 0; i < n; i++) list[i] = dw.GetMonitorDevicePathAt(i);
    return list;
  }
  public static string Get(string monitor) {
    try { return Dw().GetWallpaper(monitor) ?? ""; } catch { return ""; }
  }
  public static void Set(string monitor, string file) { Dw().SetWallpaper(monitor, file); }
  // DWPOS_FILL = 4, DWPOS_SPAN = 5. Only changed when it would stretch a piece across monitors.
  public static void Fill() { var dw = Dw(); if (dw.GetPosition() == 5) dw.SetPosition(4); }
  public static string Rect(string monitor) {
    try { MarkRect r; Dw().GetMonitorRECT(monitor, out r); return r.Left + "," + r.Top + "," + (r.Right - r.Left) + "," + (r.Bottom - r.Top); }
    catch { return ""; }
  }
}
"@
$monitors = [MarkWallpaper]::Monitors()

if ($Action -eq 'get') {
  foreach ($m in $monitors) {
    [Console]::Out.WriteLine($m + '|' + [MarkWallpaper]::Get($m) + '|' + [MarkWallpaper]::Rect($m))
  }
  exit 0
}

if ($Action -eq 'map') {
  if ($Fill) { [MarkWallpaper]::Fill() }
  foreach ($pair in ($Map -split '\*')) {
    if (-not $pair) { continue }
    $id, $file = $pair -split '\|', 2
    if (-not (Test-Path -LiteralPath $file)) { throw "file not found: $file" }
    [MarkWallpaper]::Set($id, (Resolve-Path -LiteralPath $file).Path)
  }
  [Console]::Out.WriteLine('ok')
  exit 0
}

if (-not (Test-Path -LiteralPath $Path)) { throw "file not found: $Path" }
$full = (Resolve-Path -LiteralPath $Path).Path
foreach ($m in $monitors) {
  if ($Monitor -and $m -ne $Monitor) { continue }
  [MarkWallpaper]::Set($m, $full)
}
[Console]::Out.WriteLine('ok')
