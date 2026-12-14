$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
function Fill-Facet($g, $hex, [float[]]$xy) {
    $brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($hex))
    $pts = New-Object 'System.Drawing.PointF[]' ($xy.Count/2)
    for ($k = 0; $k -lt $pts.Length; ++$k) {
       $pts[$k] = [System.Drawing.PointF]::new($xy[$k*2], $xy[$k*2+1])
    }
    $g.FillPolygon($brush, $pts)
    $brush.Dispose()
}
$icons = @()
$sizes = @(16,20,24,32,40,48,64,96,128,256)
foreach ($size in $sizes) {
    $bmp = [System.Drawing.Bitmap]::new($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g.ScaleTransform($size/42.0,$size/42.0)
    Fill-Facet $g '#1f45be' @(3,11,15,19.8,15,40,3,30.7)
    Fill-Facet $g '#5079ff' @(3,11,26,1.7,38,10.3,15,19.8)
    Fill-Facet $g '#89b7ff' @(3,11,26,1.7,38,10.3)
    Fill-Facet $g '#315fea' @(15,19.8,38,30.6,15,40)
    Fill-Facet $g '#6b91ff' @(3,30.7,15,19.8,38,30.6)
    $mem = [System.IO.MemoryStream]::new()
    $bmp.Save($mem,[System.Drawing.Imaging.ImageFormat]::Png)
    $icons += ,$mem.ToArray()
    $mem.Dispose()
    $g.Dispose()
    $bmp.Dispose()
}
$path = Join-Path $PSScriptRoot 'app.ico'
$stream = [System.IO.File]::Open($path,[System.IO.FileMode]::Create)
$writer = [System.IO.BinaryWriter]::new($stream)
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; ++$i) {
        $writer.Write([byte]($sizes[$i]%256))
        $writer.Write([byte]($sizes[$i]%256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$icons[$i].Length)
        $writer.Write([uint32]$offset)
        $offset += $icons[$i].Length
    }
    foreach ($png in $icons) { $writer.Write([byte[]]$png) }
} finally { $writer.Dispose(); $stream.Dispose() }
