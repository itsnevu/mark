# set-wallpaper.ps1: per-monitor wallpaper through the IDesktopWallpaper COM API.
#   -Action get                       print "monitorDevicePath|wallpaperPath" per monitor
#   -Action set -Path <file>          set <file> on every monitor
#   -Action set -Path <file> -Monitor <devicePath>   set it on one monitor
param(
  [ValidateSet('get', 'set')] [string]$Action = 'set',
  [string]$Path = '',
  [string]$Monitor = ''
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
}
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
}
"@
$monitors = [MarkWallpaper]::Monitors()

if ($Action -eq 'get') {
  foreach ($m in $monitors) {
    [Console]::Out.WriteLine($m + '|' + [MarkWallpaper]::Get($m))
  }
  exit 0
}

if (-not (Test-Path -LiteralPath $Path)) { throw "file not found: $Path" }
$full = (Resolve-Path -LiteralPath $Path).Path
foreach ($m in $monitors) {
  if ($Monitor -and $m -ne $Monitor) { continue }
  [MarkWallpaper]::Set($m, $full)
}
[Console]::Out.WriteLine('ok')
