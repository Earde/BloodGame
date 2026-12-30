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
$carScript = Join-Path $repoRoot "assets\scripts\build_sports_car.py"
$carGlbOut = Join-Path $webDir "public\assets\sports_car.glb"
$maxWasmBytes = 512 * 1024

New-Item -ItemType Directory -Path (Split-Path $wasmOut -Parent) -Force | Out-Null
New-Item -ItemType Directory -Path (Split-Path $carGlbOut -Parent) -Force | Out-Null

Invoke-Step "1/12 Fetch/verify CC0 assets & HDRIs (manifest)" {
    node $fetchScript
}

Invoke-Step "2/12 Headless Blender build (sports_car.glb)" {
    & $blenderExe --background --factory-startup --python-exit-code 1 --python $carScript -- --out $carGlbOut
}

Push-Location $webDir
try {
    Invoke-Step "3/12 glTF asset gate (validator + budgets)" {
        node tests/verify-assets.mjs
    }
} finally {
    Pop-Location
}

Push-Location $simDir
try {
    Invoke-Step "4/12 blood check (sim)" { blood check }
    Invoke-Step "5/12 blood lint (sim)" { blood lint }
    Invoke-Step "6/12 blood test (sim)" { blood test }
    Invoke-Step "7/12 blood build wasm32 (sim -> web/public/sim.wasm)" {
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
    Invoke-Step "8/12 npm typecheck & build (web + turntable)" {
        npm run typecheck
        if ($LASTEXITCODE -ne 0) { return }
        npm run build
    }
    Invoke-Step "9/12 HDRI Studio Turntable verification" {
        node tests/verify-turntable.mjs
    }
    Invoke-Step "10/12 Playwright visual & telemetry verification (solo)" {
        node tests/verify-visual.mjs
    }
    Invoke-Step "11/12 Playwright 2-tab P2P WebRTC E2E verification" {
        node tests/verify-p2p.mjs
    }
    Invoke-Step "12/12 Playwright feature scenarios & filmstrip verification" {
        node tests/verify-scenarios.mjs
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "ALL VERIFICATION CHECKS PASSED." -ForegroundColor Green
