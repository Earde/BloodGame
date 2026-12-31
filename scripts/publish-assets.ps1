#Requires -Version 7.0
param(
    [string]$Repo = "Earde/BloodGame",
    [string]$Tag = "assets-latest",
    [string]$Title = "BloodGame Runtime Assets (Zero-LFS)"
)
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$publicDir = Join-Path $repoRoot "web\public"
$stageDir = Join-Path ([System.IO.Path]::GetTempPath()) "bloodgame-release-assets"

if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

try {
    # 1. sim.wasm
    $wasm = Join-Path $publicDir "sim.wasm"
    if (-not (Test-Path $wasm)) { throw "Missing $wasm — build sim.wasm first." }
    Copy-Item $wasm (Join-Path $stageDir "sim.wasm")

    # 2. All GLB meshes (base + LOD1)
    Get-ChildItem (Join-Path $publicDir "assets") -Filter "*.glb" -File | ForEach-Object {
        Copy-Item $_.FullName (Join-Path $stageDir $_.Name)
    }

    # 3. Runtime HDRI
    $hdr = Join-Path $publicDir "assets\env\qwantani_sunset_puresky_1k.hdr"
    if (Test-Path $hdr) {
        Copy-Item $hdr (Join-Path $stageDir (Split-Path $hdr -Leaf))
    }

    # 4. Runtime textures ONLY (excludes Blender-only painted_plaster_wall, concrete_floor_worn_02, rusty_painted_metal)
    $ao = Join-Path $publicDir "assets\textures\ferrari_ao.png"
    if (Test-Path $ao) {
        Copy-Item $ao (Join-Path $stageDir "ferrari_ao.png")
    }
    foreach ($folder in @("asphalt_02", "concrete_tiles_02")) {
        $dir = Join-Path $publicDir "assets\textures\$folder"
        if (Test-Path $dir) {
            Get-ChildItem $dir -File | ForEach-Object {
                Copy-Item $_.FullName (Join-Path $stageDir "${folder}__$($_.Name)")
            }
        }
    }

    # 5. Built hashed web bundles (edge-cached immutable by Cloudflare Worker)
    $distAssetsDir = Join-Path $repoRoot "web\dist\assets"
    if (Test-Path $distAssetsDir) {
        Get-ChildItem $distAssetsDir -File | Where-Object { $_.Extension -match '^\.(js|mjs|css)$' } | ForEach-Object {
            Copy-Item $_.FullName (Join-Path $stageDir $_.Name)
        }
    }

    $files = Get-ChildItem $stageDir -File | Sort-Object Name
    $totalBytes = ($files | Measure-Object -Property Length -Sum).Sum
    Write-Host ("Staged {0} runtime asset files ({1:N2} MB)" -f $files.Count, ($totalBytes / 1MB)) -ForegroundColor Cyan

    # Ensure release exists (create if missing)
    $releaseExists = $false
    try {
        gh release view $Tag --repo $Repo --json tagName *> $null
        if ($LASTEXITCODE -eq 0) { $releaseExists = $true }
    } catch {
        $releaseExists = $false
    }

    if (-not $releaseExists) {
        Write-Host "Creating GitHub Release '$Tag' on $Repo..." -ForegroundColor Yellow
        gh release create $Tag --repo $Repo --title $Title --notes "Automated runtime binary bundle (WASM, GLB meshes, HDRI, runtime PBR maps) for Zero-LFS Cloudflare Workers edge proxy. Excludes Blender-only build textures." --latest
        if ($LASTEXITCODE -ne 0) { throw "Failed to create release $Tag" }
    }

    $paths = $files | ForEach-Object { $_.FullName }
    Write-Host "Uploading $($paths.Count) assets with --clobber..." -ForegroundColor Cyan
    gh release upload $Tag @paths --repo $Repo --clobber
    if ($LASTEXITCODE -ne 0) { throw "Failed to upload release assets" }

    Write-Host "Published runtime assets to https://github.com/$Repo/releases/tag/$Tag" -ForegroundColor Green
} finally {
    if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
}
