# fetch-webview2.ps1 - ambil DLL WebView2 dari NuGet ke desktop/lib/ (tanpa npm).
# Pemakaian:  powershell -NoProfile -ExecutionPolicy Bypass -File desktop/fetch-webview2.ps1
param(
  [string]$Version = '1.0.2903.40',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$lib = Join-Path $PSScriptRoot 'lib'
$bootstrapper = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703'
$files = @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')

function Test-WebView2Runtime {
  $guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  $keys = @(
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$guid",
    "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid",
    "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid"
  )
  foreach ($k in $keys) {
    $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
    if ($pv -and $pv -ne '0.0.0.0') { return $pv }
  }
  return $null
}

$have = $files | Where-Object { Test-Path (Join-Path $lib $_) }
if (-not $Force -and $have.Count -eq $files.Count) {
  Write-Host "OK  DLL WebView2 sudah ada di $lib (pakai -Force untuk unduh ulang)"
} else {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'win-arm64' }
          elseif ([Environment]::Is64BitProcess) { 'win-x64' } else { 'win-x86' }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) "mark-webview2-$Version"
  $zip = Join-Path $tmp 'pkg.zip'
  $out = Join-Path $tmp 'pkg'
  if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
  New-Item -ItemType Directory -Force $tmp | Out-Null

  $url = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$Version"
  Write-Host "..  unduh Microsoft.Web.WebView2 $Version dari NuGet"
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $out -Force

  $netDir = @('net462', 'net45') | ForEach-Object { Join-Path $out "lib\$_" } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $netDir) { throw "Paket NuGet tidak berisi lib\net462 atau lib\net45. Struktur paket berubah?" }
  $loader = Join-Path $out "runtimes\$arch\native\WebView2Loader.dll"
  if (-not (Test-Path $loader)) { throw "WebView2Loader.dll for $arch was not found in the package." }

  New-Item -ItemType Directory -Force $lib | Out-Null
  Copy-Item (Join-Path $netDir 'Microsoft.Web.WebView2.Core.dll') $lib -Force
  Copy-Item (Join-Path $netDir 'Microsoft.Web.WebView2.WinForms.dll') $lib -Force
  Copy-Item $loader $lib -Force
  Remove-Item -Recurse -Force $tmp

  foreach ($f in $files) {
    if (-not (Test-Path (Join-Path $lib $f))) { throw "Gagal menyalin $f" }
  }
  Write-Host "OK  DLL WebView2 $Version ($arch) -> $lib"
}

$rt = Test-WebView2Runtime
if ($rt) {
  Write-Host "OK  WebView2 Runtime $rt terpasang"
} else {
  Write-Warning "WebView2 Runtime belum terpasang. Overlay butuh runtime ini."
  Write-Warning "Unduh Evergreen Bootstrapper: $bootstrapper"
  exit 2
}
