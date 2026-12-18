# Draws src/Verti.App/Assets/verti.ico, Verti's logo (the V as a check mark, Ember colors), at every size Windows asks
# for. The shape is the one in Assets/verti-icon.svg, on a 256 grid; small sizes get a thicker stroke so the check
# stays solid at 16 px. Run from anywhere: powershell -File tools/make-icon.ps1
Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot '..\src\Verti.App\Assets\verti.ico'
$sizes = 16, 20, 24, 32, 40, 48, 64, 96, 128, 256

function Draw-Logo([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'; $g.PixelOffsetMode = 'HighQuality'; $g.Clear([System.Drawing.Color]::Transparent)
    $s = $size / 256.0

    $r = 56 * $s * 2
    $tile = New-Object System.Drawing.Drawing2D.GraphicsPath
    $tile.AddArc(0, 0, $r, $r, 180, 90); $tile.AddArc($size - $r, 0, $r, $r, 270, 90)
    $tile.AddArc($size - $r, $size - $r, $r, $r, 0, 90); $tile.AddArc(0, $size - $r, $r, $r, 90, 90); $tile.CloseFigure()
    $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(0x1C, 0x1C, 0x1C))), $tile)

    $width = [Math]::Max(30 * $s, [Math]::Min(2.6, 30 * $s * 1.4))   # thicker only where 30 on 256 would be under ~2.6 px
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(0xFF, 0x7A, 0x1A)), $width
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
    $pts = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF (70 * $s), (124 * $s)),
        (New-Object System.Drawing.PointF (114 * $s), (182 * $s)),
        (New-Object System.Drawing.PointF (190 * $s), (72 * $s)))
    $g.DrawLines($pen, $pts)
    $g.Dispose()
    return $bmp
}

# 256 px as PNG (the usual way), the others as 32-bit bitmaps, which every reader of .ico files takes, the tray included.
function Get-Dib($bmp) {
    $n = $bmp.Width
    $ms = New-Object System.IO.MemoryStream
    $w = New-Object System.IO.BinaryWriter $ms
    $mask = [int]([Math]::Ceiling($n / 32.0) * 4) * $n
    $w.Write([uint32]40); $w.Write([int32]$n); $w.Write([int32]($n * 2)); $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]0); $w.Write([uint32]($n * $n * 4 + $mask)); $w.Write([int32]0); $w.Write([int32]0); $w.Write([uint32]0); $w.Write([uint32]0)
    for ($y = $n - 1; $y -ge 0; $y--) {                                   # bottom-up rows, BGRA
        for ($x = 0; $x -lt $n; $x++) { $c = $bmp.GetPixel($x, $y); $w.Write([byte]$c.B); $w.Write([byte]$c.G); $w.Write([byte]$c.R); $w.Write([byte]$c.A) }
    }
    $w.Write((New-Object byte[] $mask))                                    # AND mask unused: the alpha channel decides
    $w.Flush(); return $ms.ToArray()
}

$frames = foreach ($size in $sizes) {
    $bmp = Draw-Logo $size
    if ($size -ge 256) { $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $data = $ms.ToArray() }
    else { $data = Get-Dib $bmp }
    $bmp.Dispose()
    , @($size, $data)
}

$file = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $file
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($f in $frames) {
    $px = if ($f[0] -ge 256) { 0 } else { $f[0] }
    $w.Write([byte]$px); $w.Write([byte]$px); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$f[1].Length); $w.Write([uint32]$offset)
    $offset += $f[1].Length
}
foreach ($f in $frames) { $w.Write([byte[]]$f[1]) }
$w.Flush()
[System.IO.File]::WriteAllBytes([System.IO.Path]::GetFullPath($out), $file.ToArray())
"Wrote $out ($($sizes -join ', ') px)"
