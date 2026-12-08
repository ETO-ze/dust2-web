param([switch]$NoBrowser, [ValidateRange(1024,65535)] [int]$Port = 33440)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$Port/"
$preview = Join-Path $repo 'artifacts\performance-maps'

function Test-Preview {
    try {
        $status = Invoke-RestMethod -Uri ($url + 'perf/health') -TimeoutSec 2
        return ($status.ok -eq $true -and $status.maps -eq 9)
    } catch { return $false }
}

if (-not (Test-Preview)) {
    $mapRoot = Join-Path $preview 'maps-v1'
    if (Test-Path -LiteralPath (Join-Path $repo 'maps-v1\catalog.json')) { $mapRoot = Join-Path $repo 'maps-v1' }
    if ($env:PERF_MAP_ROOT) { $mapRoot = $env:PERF_MAP_ROOT }
    $dist = Join-Path $preview 'client-dist'
    $portalEntry = 'scripts\maps\mode-ui\index.html'
    if ($env:PERF_GAME_DIST) { $dist = $env:PERF_GAME_DIST }
    else {
        $built = @($dist, (Join-Path $repo 'dist'), (Join-Path $preview 'portal-client-dist')) | Where-Object {
            Test-Path -LiteralPath (Join-Path $_ $portalEntry) -PathType Leaf
        } | Select-Object -First 1
        if ($built) { $dist = $built }
        else {
            $dist = Join-Path $preview 'portal-client-dist'
            $priorBuild = $env:DUSTII_REVIEW_BUILD
            Push-Location -LiteralPath $repo
            try {
                $env:DUSTII_REVIEW_BUILD = '1'
                & (Join-Path $repo 'node_modules\.bin\vite.cmd') build --outDir $dist
                if ($LASTEXITCODE -ne 0) { throw 'Could not build the map pool client.' }
            } finally { $env:DUSTII_REVIEW_BUILD = $priorBuild; Pop-Location }
        }
    }
    if (-not $env:PERF_QUALITY_MAP_LIBRARY -and (Test-Path -LiteralPath 'E:\CodexBuilds\dust2-map-library\exports.json' -PathType Leaf)) {
        $env:PERF_QUALITY_MAP_LIBRARY = 'E:\CodexBuilds\dust2-map-library'
    }
    if (-not $env:PERF_QUALITY_TRANSPORT -and (Test-Path -LiteralPath 'D:\CodexBuilds\dust2-loading-transport\package' -PathType Container)) {
        $env:PERF_QUALITY_TRANSPORT = 'D:\CodexBuilds\dust2-loading-transport\package'
    }
    foreach ($path in @((Join-Path $mapRoot 'catalog.json'), (Join-Path $dist $portalEntry), (Join-Path $dist 'private.html'), (Join-Path $dist 'portal-tools.html'), (Join-Path $repo 'node_modules\ws\package.json'))) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing local preview file: $path" }
    }
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $env:PORT = [string]$Port
    $env:PERF_MAP_ROOT = $mapRoot
    $env:PERF_GAME_DIST = $dist
    $env:PERF_PUBLIC_DIR = Join-Path $repo 'public'
    Remove-Item Env:PERF_ASSET_BASE_URL -ErrorAction SilentlyContinue
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    [void](New-Item -ItemType Directory -Force -Path $preview)
    $output = Join-Path $preview ("preview-" + $stamp + ".log")
    $errors = Join-Path $preview ("preview-" + $stamp + ".err.log")
    $process = Start-Process -FilePath $node -ArgumentList 'server/performance-maps.js' -WorkingDirectory $repo -WindowStyle Hidden -PassThru -RedirectStandardOutput $output -RedirectStandardError $errors
    for ($i = 0; $i -lt 30; $i++) {
        if (Test-Preview) { break }
        if ($process.HasExited) { throw "Preview startup failed. See $errors" }
        Start-Sleep -Milliseconds 350
    }
    if (-not (Test-Preview)) { throw "Preview did not respond. See $errors" }
}
Write-Output $url
if (-not $NoBrowser) { Start-Process $url }
