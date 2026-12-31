#Requires -Version 7.0
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-z0-9][a-z0-9-]*$')]
    [string]$Name,

    [string]$BaseTag = "loop-v5.1.1-core"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path (Join-Path $PSScriptRoot "..\.git"))) {
    throw "Repository is not initialized with Git yet."
}

$dirty = git status --porcelain
if ($dirty) {
    throw "Working tree is not clean. Commit or stash changes before starting a clean-slate experiment:`n$dirty"
}

$tagExists = git tag -l $BaseTag
if (-not $tagExists) {
    throw "Base tag '$BaseTag' not found. Available tags: $(git tag -l | Out-String)"
}

$branch = "exp/$Name"
$branchExists = git branch --list $branch
if ($branchExists) {
    throw "Branch '$branch' already exists. Choose a new experiment name or delete the old branch first."
}

git checkout -b $branch $BaseTag

Write-Host ""
Write-Host "Clean-slate Loop v5.1 experiment branch created: $branch (from $BaseTag)" -ForegroundColor Green
Write-Host "Workflow:" -ForegroundColor Cyan
Write-Host "  1. Run the Loop v5.1 pipeline on this disposable branch."
Write-Host "  2. Cherry-pick improvements to docs/, .agents/skills/, verify.ps1, web/tests/ back onto 'main'."
Write-Host "  3. Discard/reset freely: git checkout main && git branch -D $branch"
