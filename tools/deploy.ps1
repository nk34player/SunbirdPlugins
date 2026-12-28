# Copies built plugins from dist\ into Sunbird's plugins folder, where Discord loads them at start.
# Pass plugin names to copy those; with none, it updates every plugin already installed there and
# installs nothing new. A plugin's other build (its .js when copying the .wasm, and the reverse) is
# removed, since Sunbird would otherwise keep a stale copy around. Restart Discord afterwards.
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy.ps1 [name ...]
# With -File, only remaining-arguments binding takes several names.
param([Parameter(ValueFromRemainingArguments)][string[]]$Names)
$ErrorActionPreference = 'Stop'

$dist = Join-Path $PSScriptRoot '..\dist'
$target = Join-Path $env:LOCALAPPDATA 'DiscordPhoenix\sunbird\plugins'
if (-not (Test-Path $target)) { throw "No Sunbird plugins folder at $target" }

$built = Get-ChildItem $dist -File | Where-Object { $_.Extension -in '.js', '.wasm' }
$installed = Get-ChildItem $target -File | ForEach-Object { $_.BaseName }
$files = if ($Names) {
    $built | Where-Object { $Names -contains $_.BaseName }
} else {
    $built | Where-Object { $installed -contains $_.BaseName }
}
$missing = $Names | Where-Object { ($built.BaseName) -notcontains $_ }
if ($missing) { throw "Not built in dist\: $($missing -join ', ')" }

foreach ($file in $files) {
    $other = if ($file.Extension -eq '.js') { '.wasm' } else { '.js' }
    $stale = Join-Path $target ($file.BaseName + $other)
    if (Test-Path $stale) {
        Remove-Item $stale
        Write-Host "removed $($file.BaseName)$other"
    }
    Copy-Item $file.FullName (Join-Path $target $file.Name) -Force
    $copied = (Get-FileHash (Join-Path $target $file.Name)).Hash
    $state = if ($copied -eq (Get-FileHash $file.FullName).Hash) { 'ok' } else { 'MISMATCH' }
    Write-Host ("{0,-28} {1,8:N0} bytes  {2}" -f $file.Name, $file.Length, $state)
}
Write-Host "copied $(@($files).Count) plugin(s) to $target. Restart Discord to load them."
