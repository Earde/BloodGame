#Requires -Version 7.0
$ErrorActionPreference = "Stop"

$repoRoot = $PSScriptRoot
$bloodBin = Join-Path $env:LOCALAPPDATA "Programs\Blood\bin"
$llvmBin = "C:\Program Files\LLVM\bin"

if (Test-Path $bloodBin) { $env:PATH = "$bloodBin;$env:PATH" }
if (Test-Path $llvmBin) { $env:PATH = "$llvmBin;$env:PATH" }
$env:BLOOD_WASM_LD = Join-Path $llvmBin "wasm-ld.exe"

$blenderExe = (Get-Command blender -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $blenderExe) {
    $blenderExe = Get-ChildItem "C:\Program Files\Blender Foundation" -Recurse -Filter "blender.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $blenderExe) {
    throw "Blender executable not found on PATH or under C:\Program Files\Blender Foundation"
}

function Invoke-Step {
    param([string]$Name, [scriptblock]$Action)
    Write-Host ""
    Write-Host "=== $Name ===" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "Step '$Name' failed with exit code $LASTEXITCODE"
    }
}

$simDir = Join-Path $repoRoot "sim"
$webDir = Join-Path $repoRoot "web"
$wasmOut = Join-Path $webDir "public\sim.wasm"
$fetchScript = Join-Path $repoRoot "assets\scripts\fetch_cc0_assets.mjs"
$assetsScript = Join-Path $repoRoot "assets\scripts\build_all_assets.py"
$assetsOutDir = Join-Path $webDir "public\assets"
$maxWasmBytes = 512 * 1024

New-Item -ItemType Directory -Path (Split-Path $wasmOut -Parent) -Force | Out-Null
New-Item -ItemType Directory -Path $assetsOutDir -Force | Out-Null

Invoke-Step "1/14 Architecture, ABI, Feature Graph & Codebase Map gate + self-test" {
    node (Join-Path $webDir "tests\verify-architecture.mjs")
    if ($LASTEXITCODE -ne 0) { return }
    node (Join-Path $webDir "tests\test-verify-architecture.mjs")
    if ($LASTEXITCODE -ne 0) { return }
    node (Join-Path $repoRoot "scripts\feature-graph.mjs") validate
    if ($LASTEXITCODE -ne 0) { return }
    node (Join-Path $webDir "tests\test-feature-graph.mjs")
    if ($LASTEXITCODE -ne 0) { return }
    node (Join-Path $webDir "tests\test-context-bus.mjs")
}

Invoke-Step "2/14 Fetch/verify CC0 assets & HDRIs (manifest)" {
    node $fetchScript
}

Invoke-Step "3/14 Headless Blender build (all assets -> GLB)" {
    & $blenderExe --background --factory-startup --python-exit-code 1 --python $assetsScript -- --out-dir $assetsOutDir
}

Push-Location $webDir
try {
    Invoke-Step "4/14 glTF asset gate (validator + budgets) + self-test" {
        node tests/verify-assets.mjs
        if ($LASTEXITCODE -ne 0) { return }
        node tests/test-verify-assets.mjs
    }
    Invoke-Step "5/14 Dead-resource & shader uniform gate + self-test" {
        node tests/verify-resources.mjs
        if ($LASTEXITCODE -ne 0) { return }
        node tests/test-verify-resources.mjs
    }
} finally {
    Pop-Location
}

Push-Location $simDir
try {
    Invoke-Step "6/14 blood check (sim)" { blood check }
    Invoke-Step "7/14 blood lint + dead-code check (sim)" {
        blood lint
        if ($LASTEXITCODE -ne 0) { return }
        blood lint --dead --entry=sim.root sim
    }
    Invoke-Step "8/14 blood test (sim)" { blood test }
    Invoke-Step "9/14 blood build wasm32 (sim -> web/public/sim.wasm)" {
        blood build sim.root --target wasm32-unknown-unknown --emit cdylib -o $wasmOut
    }
} finally {
    Pop-Location
}

if (-not (Test-Path $wasmOut)) {
    throw "Expected WASM artifact at $wasmOut"
}
$wasmSize = (Get-Item $wasmOut).Length
Write-Host ("WASM size: {0:N0} bytes ({1:N1} KiB)" -f $wasmSize, ($wasmSize / 1024.0)) -ForegroundColor Green
if ($wasmSize -ge $maxWasmBytes) {
    throw "WASM budget exceeded: $wasmSize bytes >= $maxWasmBytes bytes"
}

Push-Location $webDir
try {
    Invoke-Step "10/14 npm typecheck & build (web + turntable)" {
        npm run typecheck
        if ($LASTEXITCODE -ne 0) { return }
        npm run build
    }
    Invoke-Step "11/14 HDRI Studio Turntable verification" {
        node tests/verify-turntable.mjs
    }
    Invoke-Step "12/14 Playwright visual & telemetry verification (solo)" {
        node tests/verify-visual.mjs
    }
    Invoke-Step "13/14 Playwright 2-tab P2P WebRTC E2E verification" {
        node tests/verify-p2p.mjs
    }
    Invoke-Step "14/14 Playwright feature scenarios & filmstrip verification" {
        node tests/verify-scenarios.mjs
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "ALL VERIFICATION CHECKS PASSED." -ForegroundColor Green
