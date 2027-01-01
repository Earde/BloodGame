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

    # 4. Runtime textures ONLY (auto-discover top-level files + referenced texture subfolders in web/src)
    $texRoot = Join-Path $publicDir "assets\textures"
    if (Test-Path $texRoot) {
        Get-ChildItem $texRoot -File | ForEach-Object {
            Copy-Item $_.FullName (Join-Path $stageDir $_.Name)
        }
    }
    $srcFiles = Get-ChildItem (Join-Path $repoRoot "web\src") -Recurse -Filter "*.ts" -File
    $referencedFolders = [System.Collections.Generic.HashSet[string]]::new()
    $referencedFiles = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($sf in $srcFiles) {
        $text = Get-Content -Path $sf.FullName -Raw
        foreach ($m in [regex]::Matches($text, "assets/textures/([a-zA-Z0-9_-]+)(?:/|['""])")) {
            $name = $m.Groups[1].Value
            if (Test-Path (Join-Path $texRoot $name) -PathType Container) {
                [void]$referencedFolders.Add($name)
            }
        }
        foreach ($m in [regex]::Matches($text, "\./assets/([a-zA-Z0-9_./-]+\.(?:glb|hdr|png|jpe?g))")) {
            [void]$referencedFiles.Add($m.Groups[1].Value)
        }
    }
    foreach ($folder in ($referencedFolders | Sort-Object)) {
        $dir = Join-Path $texRoot $folder
        Get-ChildItem $dir -File | ForEach-Object {
            Copy-Item $_.FullName (Join-Path $stageDir "${folder}__$($_.Name)")
        }
    }
    Write-Host ("Auto-discovered runtime texture folders: {0}" -f (($referencedFolders | Sort-Object) -join ", ")) -ForegroundColor Cyan

    # 4b. Self-audit: confirm every ./assets/... path referenced in web/src exists in staging
    $missing = @()
    foreach ($rel in ($referencedFiles | Sort-Object)) {
        $parts = $rel.Split('/')
        $mapped = if ($parts.Length -eq 1) {
            $parts[0]
        } elseif ($parts[0] -eq 'env' -and $parts.Length -eq 2) {
            $parts[1]
        } elseif ($parts[0] -eq 'textures' -and $parts.Length -eq 2) {
            $parts[1]
        } elseif ($parts[0] -eq 'textures' -and $parts.Length -eq 3) {
            "$($parts[1])__$($parts[2])"
        } else {
            $null
        }
        if (-not $mapped -or -not (Test-Path (Join-Path $stageDir $mapped))) {
            $missing += "$rel -> $mapped"
        }
    }
    if ($missing.Count -gt 0) {
        throw ("Asset self-audit failed! Missing from release staging:`n  - " + ($missing -join "`n  - "))
    }
    Write-Host ("Self-audit PASSED: all {0} asset references present in staging." -f $referencedFiles.Count) -ForegroundColor Green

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
