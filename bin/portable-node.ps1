# Windows PowerShell 5.1. Keep the host's script policy and PATH unchanged.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($arch) {
    'AMD64' { $zipName = 'node-v24.24.0-win-x64'; $digest = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc' }
    'ARM64' { $zipName = 'node-v24.24.0-win-arm64'; $digest = 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f' }
    default { throw 'Windows x64 or ARM64 required.' }
}
if ($env:LOCALAPPDATA -notmatch '^[a-zA-Z]:[\\/]') { throw 'Expected a local application data directory.' }
$base = Join-Path $env:LOCALAPPDATA 'OrcaPiWeb'
$target = Join-Path $base 'node-v24.24.0'
function Get-BridgeDigest([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $sha.Dispose() }
}
function Confirm-Directory([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe runtime location.' }
}
[void][IO.Directory]::CreateDirectory($base)
Confirm-Directory $base
if (Test-Path -LiteralPath $target) {
    Confirm-Directory $target
    $receipt = Get-Content -LiteralPath (Join-Path $target 'bridge-runtime.json') -Raw | ConvertFrom-Json
    $exe = Get-Item -LiteralPath (Join-Path $target 'node.exe')
    if (($exe.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $receipt.archive -ne $digest -or (Get-BridgeDigest $exe.FullName) -ne $receipt.node) {
        throw 'Unexpected runtime in the target. No files replaced.'
    }
    foreach ($sub in 'node_modules','node_modules\npm','node_modules\npm\bin') {
        Confirm-Directory (Join-Path $target $sub)
    }
    $entry = Get-Item -LiteralPath (Join-Path $target 'node_modules\npm\bin\npm-cli.js')
    if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($receipt.npm -and (Get-BridgeDigest $entry.FullName) -ne $receipt.npm)) {
        throw 'Unexpected npm entry. Use a clean runtime. No files replaced.'
    }
    $version = & $exe.FullName $entry.FullName --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid npm installation.' }
    exit 0
}
$temp = Join-Path $base ('tmp-' + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $temp)
$zip = Join-Path $temp 'node.zip'
Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v24.24.0/$zipName.zip" -MaximumRedirection 0 -TimeoutSec 300 -OutFile $zip
if ((Get-BridgeDigest $zip) -ne $digest) { throw 'Node.js archive checksum mismatch.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $temp)
$source = Join-Path $temp $zipName
Confirm-Directory $source
$exePath = Join-Path $source 'node.exe'
if (!(Test-Path -LiteralPath (Join-Path $source 'node_modules\npm\bin\npm-cli.js') -PathType Leaf)) { throw 'Missing npm.' }
@{archive=$digest;node=(Get-BridgeDigest $exePath);npm=(Get-BridgeDigest (Join-Path $source 'node_modules\npm\bin\npm-cli.js'))} | ConvertTo-Json | Set-Content -Encoding ASCII -LiteralPath (Join-Path $source 'bridge-runtime.json')
[IO.Directory]::Move($source, $target)
Remove-Item -LiteralPath $zip
[IO.Directory]::Delete($temp, $false)
