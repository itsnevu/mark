# make-icon.ps1: build/logo.png -> build/icon.ico (16/32/48/256) + build/icon-256.png,
# and build/icon-alert.ico (same logo with an orange dot, used while an alarm rings).
# The logo is centered on a black square. Run: npm run icon
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
function Write-Icon([string]$OutName, [bool]$Alert) {
  $src = [System.Drawing.Image]::FromFile((Join-Path $root 'build\logo.png'))
  $pngs = @()
  foreach ($size in 16, 32, 48, 256) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.SmoothingMode = 'HighQuality'
    $g.Clear([System.Drawing.Color]::Black)
    $scale = [Math]::Min($size / $src.Width, $size / $src.Height)
    $w = $src.Width * $scale; $h = $src.Height * $scale
    $g.DrawImage($src, ($size - $w) / 2, ($size - $h) / 2, $w, $h)
    if ($Alert) {
      $d = [Math]::Max(6, [int]($size * 0.42))
      $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 255, 160, 40))
      $g.FillEllipse($brush, $size - $d, 0, $d, $d)
      $brush.Dispose()
    }
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    if ($size -eq 256 -and -not $Alert) { [IO.File]::WriteAllBytes((Join-Path $root 'build\icon-256.png'), $ms.ToArray()) }
    $pngs += , @($size, $ms.ToArray())
    $g.Dispose(); $bmp.Dispose()
  }
  $src.Dispose()
  $out = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter $out
  $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$pngs.Count)
  $offset = 6 + 16 * $pngs.Count
  foreach ($p in $pngs) {
    $s = if ($p[0] -ge 256) { 0 } else { $p[0] }
    $bw.Write([byte]$s); $bw.Write([byte]$s); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$p[1].Length); $bw.Write([UInt32]$offset)
    $offset += $p[1].Length
  }
  foreach ($p in $pngs) { $bw.Write($p[1]) }
  [IO.File]::WriteAllBytes((Join-Path $root "build\$OutName"), $out.ToArray())
  Write-Output "wrote build/$OutName"
}

Write-Icon 'icon.ico' $false
Write-Icon 'icon-alert.ico' $true
Copy-Item (Join-Path $root 'build\icon-256.png') (Join-Path $root 'public\logo-mark.png') -Force
