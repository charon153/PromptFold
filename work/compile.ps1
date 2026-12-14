param([switch]$TestBuild)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'Requires Windows x64 and .NET Framework 4.8.'
}
$app = Join-Path $PSScriptRoot 'app.html'
$dest = Join-Path (Split-Path -Parent $PSScriptRoot) 'outputs'
$flags = @('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
    '/reference:System.Web.Extensions.dll','/reference:System.Windows.Forms.dll')
if ($TestBuild) {
    $dest = Join-Path $PSScriptRoot 'host-test'
    $app = Join-Path $dest 'app.html'
    $flags += '/define:HOST_TEST_ONLY'
}
$instructions = Join-Path $PSScriptRoot 'instructions.txt'
$source = Join-Path $PSScriptRoot 'Host.cs'
$icon = Join-Path $PSScriptRoot 'app.ico'
$utf8 = New-Object System.Text.UTF8Encoding($false,$true)
if ([regex]::Matches([IO.File]::ReadAllText($app, $utf8), '__PROMPTFOLD_HOST__').Count -ne 1) { throw 'Expected one host token in app.html.' }
if ([string]::IsNullOrWhiteSpace([IO.File]::ReadAllText($instructions, $utf8))) { throw 'Missing instructions.' }
[IO.Directory]::CreateDirectory($dest) | Out-Null
$exe = Join-Path $dest 'PromptFold.exe'
if (Test-Path -LiteralPath $icon -PathType Leaf) { $flags += "/win32icon:$icon" }
& $compiler @flags "/resource:$app,app.html" "/resource:$instructions,instructions.txt" "/out:$exe" $source
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Host compilation failed ($LASTEXITCODE)." }
Write-Output "Built $exe"
