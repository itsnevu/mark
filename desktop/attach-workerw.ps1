# attach-workerw.ps1: parent a window (by HWND) to the desktop WorkerW, so it sits
# behind the desktop icons. Prints "ok" or exits non-zero.
param([Parameter(Mandatory = $true)] [long]$Hwnd)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MarkWorkerW {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  public static IntPtr Attach(IntPtr hwnd) {
    IntPtr progman = FindWindow("Progman", null);
    IntPtr res;
    // Ask Explorer to spawn the WorkerW that sits behind the icons.
    SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 0, 1000, out res);
    IntPtr worker = IntPtr.Zero;
    EnumWindows((top, l) => {
      if (FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero)
        worker = FindWindowEx(IntPtr.Zero, top, "WorkerW", null);
      return true;
    }, IntPtr.Zero);
    if (worker == IntPtr.Zero) worker = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
    if (worker == IntPtr.Zero) return IntPtr.Zero;
    return SetParent(hwnd, worker) == IntPtr.Zero ? IntPtr.Zero : worker;
  }
}
"@
$w = [MarkWorkerW]::Attach([IntPtr]$Hwnd)
if ($w -eq [IntPtr]::Zero) { [Console]::Error.WriteLine('WorkerW not found or SetParent failed'); exit 1 }
[Console]::Out.WriteLine('ok')
