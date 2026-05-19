# ── Push City Builder to GitHub ───────────────────────────────────────────────
# Right-click → "Run with PowerShell"
# OR: powershell -ExecutionPolicy Bypass -File .\push_to_github.ps1

$ErrorActionPreference = "Continue"

# Hardcoded path — always correct regardless of how the script is launched
$ProjectPath = "C:\Users\User\Downloads\godot_city_builder_assets\godot_project\mycitygame\Starter-Kit-City-Builder-48458e6f343d6369ac015c77476eb262b964df2b"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  City Builder -> GitHub Uploader" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Folder: $ProjectPath"
Write-Host ""

# Check git is installed
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Git is not installed!" -ForegroundColor Red
    Write-Host "Download: https://git-scm.com/download/win" -ForegroundColor Yellow
    Read-Host "Press Enter to close"
    exit 1
}

Set-Location $ProjectPath
Write-Host "Working dir: $(Get-Location)" -ForegroundColor Gray

# Remove any old .git folder
if (Test-Path ".git") {
    Write-Host "Removing old .git folder..." -ForegroundColor Yellow
    Remove-Item -Recurse -Force ".git"
}

Write-Host ""
Write-Host "Step 1/5 - Initialising repository..." -ForegroundColor White
git init -b main
if ($LASTEXITCODE -ne 0) {
    git init
    git checkout -b main 2>$null
}

Write-Host ""
Write-Host "Step 2/5 - Configuring identity..." -ForegroundColor White
git config user.name  "Elsino"
git config user.email "elsino.mucka.m@gmail.com"

# Write a clean .gitignore
Write-Host ""
Write-Host "Step 3/5 - Writing .gitignore and staging files..." -ForegroundColor White
@"
# Godot cache - regenerated automatically, do not commit
.godot/

# Import metadata - regenerated automatically
*.import

# OS files
.DS_Store
Thumbs.db

# Export
export_presets.cfg
build/
export/
"@ | Set-Content -Encoding UTF8 ".gitignore"

git add .
$staged = git diff --cached --name-only | Measure-Object -Line | Select-Object -ExpandProperty Lines
Write-Host "Files staged: $staged" -ForegroundColor $(if ($staged -gt 0) { "Green" } else { "Red" })

if ($staged -eq 0) {
    Write-Host ""
    Write-Host "Nothing staged! Trying with --force..." -ForegroundColor Yellow
    git add --force .
    $staged = git diff --cached --name-only | Measure-Object -Line | Select-Object -ExpandProperty Lines
    Write-Host "Files staged after force: $staged"
}

Write-Host ""
Write-Host "Step 4/5 - Creating commit..." -ForegroundColor White
git commit -m "Initial commit - Godot 4.5 city builder"

Write-Host ""
Write-Host "Step 5/5 - Pushing to GitHub..." -ForegroundColor White
git remote add origin https://github.com/Elsino/starter.git
git branch -M main
git push -u origin main

Write-Host ""
if ($LASTEXITCODE -eq 0) {
    Write-Host "SUCCESS! View at: https://github.com/Elsino/starter" -ForegroundColor Green
} else {
    Write-Host "Push failed. Check the output above." -ForegroundColor Red
    Write-Host "Make sure the repo exists at https://github.com/new (name: starter, empty)" -ForegroundColor Yellow
}

Write-Host ""
Read-Host "Press Enter to close"
