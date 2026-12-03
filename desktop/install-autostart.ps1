# install-autostart.ps1 - pasang/hapus shortcut overlay di folder Startup Windows.
# Pasang:  powershell -NoProfile -ExecutionPolicy Bypass -File desktop/install-autostart.ps1
# Hapus:   powershell -NoProfile -ExecutionPolicy Bypass -File desktop/install-autostart.ps1 -Uninstall
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'mark overlay.lnk'

if ($Uninstall) {
  if (Test-Path $lnk) {
    Remove-Item $lnk -Force
    Write-Host "OK  autostart dihapus: $lnk"
  } else {
    Write-Host "--  autostart memang belum terpasang"
  }
  exit 0
}

$overlay = Join-Path $PSScriptRoot 'overlay.ps1'
$root = Split-Path $PSScriptRoot -Parent
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = $ps
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$overlay`""
$sc.WorkingDirectory = $root
$sc.WindowStyle = 7
$sc.Description = 'mark desktop overlay'
$sc.Save()

Write-Host "OK  autostart terpasang: $lnk"
Write-Host "    Catatan: overlay hanya menampilkan data kalau server (npm start) juga jalan."
