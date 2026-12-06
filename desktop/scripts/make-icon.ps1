# make-icon.ps1 -- Generate Shihai desktop icons (build/icon.ico + build/icon.png).
# ASCII-only on purpose (PowerShell 5.1 reads BOM-less files as ANSI; Chinese comments
# got byte-paired and broke param binding). Draw: dark rounded square + cyan 4-point
# star + soft halo + companion dot. ICO = 256/32/16 PNG entries packed by hand.
param([string]$OutDir = '')
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\build'
}
Add-Type -AssemblyName System.Drawing

function New-StarBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  # dark rounded base
  $pad = [Math]::Max(2, [int]($size * 0.04))
  $r = [Math]::Max(2, [int]($size * 0.22))
  $rect = New-Object System.Drawing.Rectangle($pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad))
  $bgPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $bgPath.AddArc($rect.X, $rect.Y, 2 * $r, 2 * $r, 180, 90)
  $bgPath.AddArc($rect.Right - 2 * $r, $rect.Y, 2 * $r, 2 * $r, 270, 90)
  $bgPath.AddArc($rect.Right - 2 * $r, $rect.Bottom - 2 * $r, 2 * $r, 2 * $r, 0, 90)
  $bgPath.AddArc($rect.X, $rect.Bottom - 2 * $r, 2 * $r, 2 * $r, 90, 90)
  $bgPath.CloseFigure()
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 16, 22, 37),
    [System.Drawing.Color]::FromArgb(255, 8, 11, 20), 90)
  $g.FillPath($bgBrush, $bgPath)
  $bgBrush.Dispose(); $bgPath.Dispose()

  # center halo
  $cx = $size / 2.0; $cy = $size / 2.0; $R = $size * 0.30
  $halo = New-Object System.Drawing.Drawing2D.GraphicsPath
  $halo.AddEllipse([float]($cx - $R * 1.5), [float]($cy - $R * 1.5), [float]($R * 3), [float]($R * 3))
  $haloBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($halo)
  $haloBrush.CenterColor = [System.Drawing.Color]::FromArgb(90, 111, 211, 255)
  $haloBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 111, 211, 255))
  $g.FillPath($haloBrush, $halo)
  $haloBrush.Dispose(); $halo.Dispose()

  # 4-point sparkle
  $k = $R * 0.20
  $pts = @(
    (New-Object System.Drawing.PointF([float]$cx, [float]($cy - $R))),
    (New-Object System.Drawing.PointF([float]($cx + $k), [float]($cy - $k))),
    (New-Object System.Drawing.PointF([float]($cx + $R), [float]$cy)),
    (New-Object System.Drawing.PointF([float]($cx + $k), [float]($cy + $k))),
    (New-Object System.Drawing.PointF([float]$cx, [float]($cy + $R))),
    (New-Object System.Drawing.PointF([float]($cx - $k), [float]($cy + $k))),
    (New-Object System.Drawing.PointF([float]($cx - $R), [float]$cy)),
    (New-Object System.Drawing.PointF([float]($cx - $k), [float]($cy - $k)))
  )
  $starBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 210, 245, 255),
    [System.Drawing.Color]::FromArgb(255, 64, 140, 255), 45)
  $starPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $starPath.AddPolygon($pts)
  $g.FillPath($starBrush, $starPath)
  $starBrush.Dispose(); $starPath.Dispose()

  # companion dot
  $dot = [float]($size * 0.055)
  $g.FillEllipse([System.Drawing.Brushes]::White,
    [float]($cx + $R * 0.85), [float]($cy - $R * 0.85), $dot, $dot)
  $g.Dispose()
  return $bmp
}

function PngBytes([System.Drawing.Bitmap]$b) {
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  # comma-prefix keeps the byte[] as ONE pipeline object (PowerShell unrolls bare arrays)
  return , [byte[]] $ms.ToArray()
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$big = New-StarBitmap 256
$big.Save((Join-Path $OutDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

$sizes = @(256, 32, 16)
# build blobs (explicit, no pipeline tricks): comma-prefix preserves each byte[] as one object
$blobs = @()
$blobs += , [byte[]] (PngBytes $big)
foreach ($s in @(32, 16)) {
  $bmp = New-StarBitmap $s
  $blobs += , [byte[]] (PngBytes $bmp)
  $bmp.Dispose()
}

# ICO container: ICONDIR(6B) + N*ICONDIRENTRY(16B) + PNG blobs
$ico = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ico)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $data = $blobs[$i]
  $dim = 0
  if ($s -lt 256) { $dim = $s }
  $bw.Write([byte]$dim); $bw.Write([byte]$dim)
  $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32)
  $bw.Write([uint32]$data.Length); $bw.Write([uint32]$offset)
  $offset += $data.Length
}
foreach ($d in $blobs) { $bw.Write([byte[]]$d) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $OutDir 'icon.ico'), $ico.ToArray())
$bw.Dispose(); $ico.Dispose(); $big.Dispose()
Write-Output ("icon ok -> " + (Join-Path $OutDir 'icon.ico'))
