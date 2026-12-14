param([switch]$HtmlOnly)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Read-SourceText([string]$fileName) {
    return [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot $fileName), [System.Text.Encoding]::UTF8)
}
$dest = Join-Path (Split-Path -Parent $PSScriptRoot) 'outputs'
[System.IO.Directory]::CreateDirectory($dest) | Out-Null
$html = Read-SourceText 'editor.html'
foreach ($sourceName in @('engine.js','bridge.js')) {
    $original = '<script src="' + $sourceName + '"></script>'
    if ($html.IndexOf($original) -lt 0 -or $html.IndexOf($original) -ne $html.LastIndexOf($original)) {
        throw "Expected a single script reference to $sourceName"
    }
    $body = (Read-SourceText $sourceName).Replace('</script', '<\/script')
    $html = $html.Replace($original, "<script>`n" + $body + "`n</script>")
}
if ([regex]::Matches($html, '__PROMPTFOLD_HOST__').Count -ne 1) {throw 'Invalid host placeholder.'}
if ($html -match '<script\b[^>]+\bsrc=') {throw 'External script present.'}
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'app.html'), $html, $utf8)
$offline = $html.Replace('__PROMPTFOLD_HOST__', '')
[System.IO.File]::WriteAllText((Join-Path $dest 'PromptFold.html'), $offline, $utf8)
if (-not $HtmlOnly) {
    & (Join-Path $PSScriptRoot 'compile.ps1')
    if (-not (Test-Path -LiteralPath (Join-Path $dest 'PromptFold.exe') -PathType Leaf)) {throw 'Build did not create PromptFold.exe.'}
}
